package com.vybe.jukebox.core;

import java.io.IOException;
import java.net.Inet4Address;
import java.net.InetAddress;
import java.net.InterfaceAddress;
import java.net.NetworkInterface;
import java.nio.charset.StandardCharsets;
import java.security.SecureRandom;
import java.util.ArrayList;
import java.util.Base64;
import java.util.Collections;
import java.util.Iterator;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;
import java.util.function.Supplier;
import java.util.regex.Pattern;

/**
 * Phone requests server (a port of the PC jukebox's electron/remoteServer.cjs).
 *
 * Serves the request page on the Wi-Fi so customers can scan a QR code and request songs from their
 * phone, and the owner's VYBE Control page. Every call is answered by the jukebox screen (`bridge`),
 * so phones share the same search, queue and fair-play rules as the touchscreen.
 */
public final class PhoneServer {
    public static final int PREFERRED_PORT = 8787;
    public static final String APP_DOWNLOAD_URL = "https://github.com/moongames0101-cmyk/jukebox-releases/releases/download/phone-app/VYBE-Control.apk";
    private static final int PORT_ATTEMPTS = 10;
    private static final int MAX_BODY_BYTES = 4 * 1024;
    // per phone, per minute: only there to stop floods
    private static final Map<String, Integer> LIMITS = new LinkedHashMap<>();
    static {
        LIMITS.put("search", 40); LIMITS.put("request", 30); LIMITS.put("state", 120); LIMITS.put("message", 6);
        LIMITS.put("staffLogin", 8); LIMITS.put("staff", 180); LIMITS.put("audio", 600);
    }
    private static final long LISTEN_PASS_MS = 12L * 60 * 60 * 1000;
    private static final Pattern VIDEO_ID = Pattern.compile("^[\\w-]{11}$");

    /** Asks the jukebox screen (type, payload) → its answer */
    public interface Bridge {
        Map<String, Object> ask(String type, Map<String, Object> payload);
    }

    /** Streams a song's audio (Range requests too): "Listen on this phone" */
    public interface SongStreamer {
        void stream(String videoId, Http.Request req, Http.Response res) throws Exception;
    }

    private final Bridge bridge;
    private final Assets assets;
    private final Supplier<Map<String, Object>> about;
    private final SongStreamer streamSong;
    private final Runnable onInfoChanged;
    long listenCheckMs = 3000;

    private Http.Server server;
    private int port = 0;
    private String address = null;
    private String error = null;
    private volatile String accessKey = null;
    private Map<String, Object> internet = Json.of("status", "off", "url", null, "error", null);
    private final Map<String, List<Long>> hits = new ConcurrentHashMap<>();
    private final Map<String, Pass> listenPasses = Collections.synchronizedMap(new LinkedHashMap<>());
    private Thread addressWatch;

    private static final class Pass {
        String token;
        long until;
        long checkedAt;
        Map<String, Object> last;
    }

    public PhoneServer(Bridge bridge, Assets assets, Supplier<Map<String, Object>> about, SongStreamer streamSong, Runnable onInfoChanged) {
        this.bridge = bridge;
        this.assets = assets;
        this.about = about;
        this.streamSong = streamSong;
        this.onInfoChanged = onInfoChanged == null ? () -> {} : onInfoChanged;
    }

    public static String newAccessKey() {
        byte[] b = new byte[12];
        new SecureRandom().nextBytes(b);
        return Base64.getUrlEncoder().withoutPadding().encodeToString(b);
    }

    /** Secret that internet visitors must have (it's inside the QR code) */
    public void setAccessKey(String key) {
        accessKey = key;
        onInfoChanged.run();
    }

    public void setInternet(String status, String url, String err) {
        internet = Json.of("status", status, "url", url, "error", err);
        onInfoChanged.run();
    }

    public boolean running() { return server != null && port != 0; }

    public int port() { return port; }

    public synchronized Map<String, Object> info() {
        String localUrl = running() && address != null ? "http://" + address + ":" + port : null;
        boolean online = running() && "online".equals(internet.get("status")) && internet.get("url") != null && accessKey != null;
        String shareUrl = online ? internet.get("url") + "/?k=" + Http.encode(accessKey) : null;
        // The QR code uses the internet link when it's up (works anywhere), otherwise the Wi-Fi address
        String url = shareUrl != null ? shareUrl : localUrl;
        String connect = null;
        if (localUrl != null || shareUrl != null) {
            List<String> parts = new ArrayList<>();
            if (localUrl != null) parts.add("l=" + Http.encode(localUrl));
            if (shareUrl != null) parts.add("i=" + Http.encode(shareUrl));
            connect = "vybe://connect?" + String.join("&", parts);
        }
        // QR codes are drawn by the screen's adapter (jukebox-shim.js) from these addresses
        Map<String, Object> app = Json.of("downloadUrl", APP_DOWNLOAD_URL, "downloadQrSvg", null, "connectUrl", connect, "connectQrSvg", null);
        return Json.of(
                "running", running(),
                "url", url,
                "qrSvg", null,
                "localUrl", localUrl,
                "app", app,
                "internet", Json.of("status", running() ? internet.get("status") : "off", "url", shareUrl, "error", internet.get("error")),
                "error", running() && address == null && shareUrl == null ? "This tablet is not connected to a network." : error);
    }

    public synchronized Map<String, Object> start() {
        if (server != null) return info();
        error = null;
        for (int p = PREFERRED_PORT; p < PREFERRED_PORT + PORT_ATTEMPTS; p++) {
            try {
                server = new Http.Server("0.0.0.0", p, MAX_BODY_BYTES, this::handle);
                port = p;
                address = lanAddress();
                // Wi-Fi can drop and reconnect with a new address: keep the QR code current
                addressWatch = new Thread(() -> {
                    while (!Thread.currentThread().isInterrupted()) {
                        try { Thread.sleep(30000); } catch (InterruptedException e) { return; }
                        refreshAddress();
                    }
                }, "phone-address");
                addressWatch.setDaemon(true);
                addressWatch.start();
                onInfoChanged.run();
                return info();
            } catch (IOException e) {
                server = null; // taken: try the next port
            }
        }
        error = "Phone requests could not find a free network port.";
        onInfoChanged.run();
        return info();
    }

    public synchronized void stop() {
        if (addressWatch != null) addressWatch.interrupt();
        if (server != null) server.stop();
        server = null;
        port = 0;
        onInfoChanged.run();
    }

    void refreshAddress() {
        String next = lanAddress();
        boolean changed;
        synchronized (this) {
            changed = next == null ? address != null : !next.equals(address);
            address = next;
        }
        if (changed) onInfoChanged.run();
    }

    /** Best guess at this tablet's address on the pub's network (Wi-Fi first, never mobile data or a VPN) */
    public static String lanAddress() {
        String best = null;
        int bestScore = Integer.MIN_VALUE;
        try {
            for (NetworkInterface ni : Collections.list(NetworkInterface.getNetworkInterfaces())) {
                if (!ni.isUp() || ni.isLoopback()) continue;
                String name = ni.getName() == null ? "" : ni.getName().toLowerCase();
                for (InterfaceAddress ia : ni.getInterfaceAddresses()) {
                    InetAddress a = ia.getAddress();
                    if (!(a instanceof Inet4Address)) continue;
                    String ip = a.getHostAddress();
                    if (ip.startsWith("169.254.")) continue;
                    int score = 0;
                    if (ip.startsWith("192.168.")) score += 30;
                    else if (ip.startsWith("10.")) score += 20;
                    else if (ip.matches("^172\\.(1[6-9]|2\\d|3[01])\\..*")) score += 10;
                    if (name.matches("^(wlan|wl|eth|en|wifi).*")) score += 15;
                    if (name.matches("^(rmnet|ccmni|pdp|tun|tap|v4-|dummy|p2p|bt|virbr|docker|veth).*")) score -= 40;
                    if (score > bestScore) { bestScore = score; best = ip; }
                }
            }
        } catch (Exception ignored) {
        }
        return best;
    }

    /** Simple per-phone rate limit so one person can't flood the jukebox */
    boolean allowed(String ip, String kind) {
        long now = System.currentTimeMillis();
        String key = ip + "|" + kind;
        List<Long> recent = hits.computeIfAbsent(key, k -> Collections.synchronizedList(new ArrayList<>()));
        synchronized (recent) {
            recent.removeIf(t -> now - t >= 60000);
            if (recent.size() >= LIMITS.get(kind)) return false;
            recent.add(now);
        }
        if (hits.size() > 2000) hits.clear();
        return true;
    }

    private static boolean isLoopback(String addr) {
        return addr != null && (addr.startsWith("127.") || addr.equals("0:0:0:0:0:0:0:1") || addr.equals("::1"));
    }

    /** Internet requests arrive through the local tunnel (loopback) with Cloudflare's header naming the phone */
    static boolean viaTunnel(Http.Request req) {
        return isLoopback(req.remote) && req.headers.containsKey("cf-connecting-ip");
    }

    static String clientIp(Http.Request req) {
        if (viaTunnel(req)) {
            String v = req.header("cf-connecting-ip").split(",")[0].trim();
            return v.length() > 64 ? v.substring(0, 64) : v;
        }
        return req.remote.replaceFirst("^::ffff:", "");
    }

    static String readCookie(Http.Request req, String name) {
        for (String part : req.header("cookie").split(";")) {
            String p = part.trim();
            int eq = p.indexOf('=');
            if (eq > 0 && p.substring(0, eq).equals(name)) return Http.decode(p.substring(eq + 1));
        }
        return null;
    }

    private static String cut(Object v, int max) {
        if (!(v instanceof String)) return "";
        String s = (String) v;
        return s.length() > max ? s.substring(0, max) : s;
    }

    private static Map<String, Object> body(Http.Request req) {
        if (req.body == null) throw new IllegalArgumentException("too large");
        Map<String, Object> m = Json.obj(Json.parse(req.bodyText().isEmpty() ? "{}" : req.bodyText()));
        return m == null ? new LinkedHashMap<>() : m;
    }

    private static final String EXPIRED_PAGE = "<!doctype html><html lang=\"en\"><head><meta charset=\"utf-8\"><meta name=\"viewport\" content=\"width=device-width, initial-scale=1\"><title>VYBE</title>"
            + "<meta name=\"theme-color\" content=\"#06040d\"><style>body{margin:0;min-height:100vh;display:grid;place-items:center;background:radial-gradient(90vw 60vh at -10% -8%,rgba(154,61,255,.34),transparent 70%),radial-gradient(90vw 60vh at 110% -4%,rgba(43,140,255,.28),transparent 70%),#06040d;color:#f4f1ff;font-family:system-ui,-apple-system,'Segoe UI',Roboto,sans-serif;text-align:center;padding:24px}"
            + "svg{width:150px;height:auto;overflow:visible;filter:drop-shadow(-2px 0 6px rgba(154,61,255,.6)) drop-shadow(2px 0 6px rgba(43,140,255,.6))}h1{font-size:24px;letter-spacing:-.5px;margin:30px 0 0}p{color:rgba(236,230,255,.72);line-height:1.55;max-width:300px;margin:10px auto 0;font-size:16px}</style></head>"
            + "<body><div><svg viewBox=\"-8 -10 720 120\" role=\"img\" aria-label=\"VYBE\"><defs><linearGradient id=\"s\" x1=\"0\" y1=\"0\" x2=\"0\" y2=\"1\"><stop offset=\"0\" stop-color=\"#fff\"/><stop offset=\".55\" stop-color=\"#e2dcf7\"/><stop offset=\"1\" stop-color=\"#a59fcf\"/></linearGradient></defs><g fill=\"none\" stroke=\"url(#s)\" stroke-width=\"13\" stroke-miterlimit=\"6\"><path d=\"M6 6 L75 94 L144 6\"/><path d=\"M200 6 L265 52 L330 6 M265 52 V100\"/><path d=\"M396 0 V100 M390 6 H468 A22 22 0 0 1 468 50 H396 M396 50 H474 A22 22 0 0 1 474 94 H390\"/><path d=\"M560 6 H700 M574 50 H684 M560 94 H700\"/></g></svg><h1>This link has expired</h1><p>Scan the QR code on the jukebox again to get a new one.</p></div></body></html>";

    void handle(Http.Request req, Http.Response res) throws Exception {
        String ip = clientIp(req);
        String path = req.path;
        String m = req.method;

        // "Who are you?": lets VYBE Control find jukeboxes on the Wi-Fi. Only its name and version.
        if (m.equals("GET") && path.equals("/api/hello")) {
            Map<String, Object> me = new LinkedHashMap<>();
            try { me = about.get(); } catch (Exception ignored) { }
            String name = Json.str(me, "name").isEmpty() ? "VYBE jukebox" : Json.str(me, "name");
            res.json(200, Json.of("vybe", "jukebox", "id", Json.str(me, "id"), "name", name.length() > 60 ? name.substring(0, 60) : name, "version", Json.str(me, "version")),
                    Http.headers("Access-Control-Allow-Origin", "*"));
            return;
        }

        boolean isPage = m.equals("GET") && (path.equals("/") || path.equals("/index.html") || path.equals("/control"));
        // Internet visitors need the secret from the QR code (kept in a cookie after the first visit)
        if (viaTunnel(req)) {
            String given = req.param("k");
            String key = accessKey;
            if (isPage && !given.isEmpty() && key != null && given.equals(key)) {
                res.send(302, null, new byte[0], Http.headers(
                        "Set-Cookie", "jk=" + Http.encode(given) + "; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=43200",
                        "Location", path.equals("/control") ? "/control" : "/",
                        "Cache-Control", "no-store"));
                return;
            }
            String cookie = readCookie(req, "jk");
            if (key == null || !key.equals(cookie)) {
                if (isPage) { res.send(403, "text/html; charset=utf-8", EXPIRED_PAGE.getBytes(StandardCharsets.UTF_8), Http.headers("Cache-Control", "no-store")); return; }
                if (path.equals("/favicon.ico")) { res.send(204, null, new byte[0], null); return; }
                res.json(403, Json.of("ok", false, "expired", true, "message", "This link has expired. Ask for a fresh QR code from the jukebox."), null);
                return;
            }
        }

        try {
            if (isPage) {
                byte[] html = assets.read(path.equals("/control") ? "remote/control.html" : "remote/index.html");
                res.send(200, "text/html; charset=utf-8", html, Http.headers(
                        "Cache-Control", "no-store",
                        "X-Content-Type-Options", "nosniff",
                        "Referrer-Policy", "no-referrer",
                        "Content-Security-Policy", "default-src 'self'; img-src * data:; font-src 'self' data:; style-src 'self' 'unsafe-inline'; script-src 'self' 'unsafe-inline'; connect-src 'self'"));
                return;
            }
            if (m.equals("GET") && path.equals("/api/state")) {
                if (!allowed(ip, "state")) { res.json(429, Json.of("ok", false, "message", "Slow down a little."), null); return; }
                res.json(200, bridge.ask("state", new LinkedHashMap<>()), null);
                return;
            }
            if (m.equals("GET") && path.equals("/api/search")) {
                if (!allowed(ip, "search")) { res.json(429, Json.of("ok", false, "message", "Too many searches. Try again in a minute."), null); return; }
                res.json(200, bridge.ask("search", Json.of("q", cut(req.param("q"), 80))), null);
                return;
            }
            if (m.equals("POST") && path.equals("/api/request")) {
                if (!allowed(ip, "request")) { res.json(429, Json.of("ok", false, "message", "Too many requests. Try again in a minute."), null); return; }
                Map<String, Object> b = body(req);
                res.json(200, bridge.ask("request", Json.of("trackId", cut(b.get("trackId"), 300), "name", cut(b.get("name"), 40), "phoneId", "ip:" + ip)), null);
                return;
            }
            if (m.equals("POST") && path.equals("/api/message")) {
                if (!allowed(ip, "message")) { res.json(429, Json.of("ok", false, "message", "Too many messages. Try again in a minute."), null); return; }
                Map<String, Object> b = body(req);
                res.json(200, bridge.ask("message", Json.of("queueId", cut(b.get("queueId"), 80), "text", cut(b.get("text"), 200), "phoneId", "ip:" + ip)), null);
                return;
            }

            // "Listen on this phone": the song the jukebox is playing, for signed-in staff, and nothing else
            if (m.equals("GET") && path.equals("/api/staff/audio")) {
                if (!allowed(ip, "audio")) { res.json(429, Json.of("ok", false, "message", "Slow down a little."), null); return; }
                String ticket = cut(req.param("ticket"), 64);
                String v = req.param("v");
                Pass pass = listenPasses.get(ticket);
                if (pass == null || pass.until < System.currentTimeMillis() || !VIDEO_ID.matcher(v).matches()) {
                    res.json(403, Json.of("ok", false, "message", "Listening has stopped. Tap Listen again."), null);
                    return;
                }
                if (System.currentTimeMillis() - pass.checkedAt >= listenCheckMs) {
                    pass.last = bridge.ask("staffState", Json.of("token", pass.token));
                    pass.checkedAt = System.currentTimeMillis();
                }
                if (pass.last == null || !Json.bool(pass.last, "ok")) {
                    listenPasses.remove(ticket); // signed out, or the PIN changed
                    res.json(403, Json.of("ok", false, "message", "Listening has stopped. Sign in again."), null);
                    return;
                }
                if (!v.equals(pass.last.get("listen"))) { res.json(403, Json.of("ok", false, "message", "That song isn’t playing."), null); return; }
                if (streamSong == null) { res.json(404, Json.of("ok", false, "message", "Not found"), null); return; }
                streamSong.stream(v, req, res);
                return;
            }

            // Staff controls (admin PIN): pause, skip, volume, remove songs from the queue
            if (path.startsWith("/api/staff/")) {
                String kind = path.equals("/api/staff/login") ? "staffLogin" : "staff";
                if (!allowed(ip, kind)) {
                    res.json(429, Json.of("ok", false, "message", kind.equals("staffLogin") ? "Too many tries. Wait a minute." : "Slow down a little."), null);
                    return;
                }
                String token = cut(req.header("x-staff-token"), 100);
                if (m.equals("POST") && path.equals("/api/staff/login")) {
                    Map<String, Object> b = body(req);
                    res.json(200, bridge.ask("staffLogin", Json.of("pin", cut(b.get("pin"), 12), "phoneId", "ip:" + ip, "remember", Boolean.TRUE.equals(b.get("remember")))), null);
                    return;
                }
                if (m.equals("GET") && path.equals("/api/staff/state")) { res.json(200, bridge.ask("staffState", Json.of("token", token)), null); return; }
                if (m.equals("GET") && path.equals("/api/staff/robot")) { res.json(200, bridge.ask("staffRobot", Json.of("token", token)), null); return; }
                if (m.equals("POST") && path.equals("/api/staff/action")) {
                    Map<String, Object> b = body(req);
                    Object value = b.get("value") instanceof Number || b.get("value") instanceof Boolean ? b.get("value") : null;
                    res.json(200, bridge.ask("staffAction", Json.of("token", token, "action", cut(b.get("action"), 20), "value", value,
                            "queueId", cut(b.get("queueId"), 80), "trackId", cut(b.get("trackId"), 200), "key", cut(b.get("key"), 30))), null);
                    return;
                }
                if (m.equals("POST") && path.equals("/api/staff/listen")) {
                    Map<String, Object> st = bridge.ask("staffState", Json.of("token", token));
                    if (st == null || !Json.bool(st, "ok")) { res.json(200, st == null ? Json.of("ok", false) : st, null); return; }
                    byte[] t = new byte[24];
                    new SecureRandom().nextBytes(t);
                    String ticket = Base64.getUrlEncoder().withoutPadding().encodeToString(t);
                    Pass p = new Pass();
                    p.token = token;
                    p.until = System.currentTimeMillis() + LISTEN_PASS_MS;
                    p.checkedAt = System.currentTimeMillis();
                    p.last = st;
                    synchronized (listenPasses) {
                        listenPasses.put(ticket, p);
                        Iterator<String> it = listenPasses.keySet().iterator();
                        while (listenPasses.size() > 50 && it.hasNext()) { it.next(); it.remove(); }
                    }
                    res.json(200, Json.of("ok", true, "ticket", ticket, "listen", st.get("listen"), "position", st.get("position"), "duration", st.get("duration"), "isPlaying", st.get("isPlaying")), null);
                    return;
                }
                if (m.equals("POST") && path.equals("/api/staff/logout")) { res.json(200, bridge.ask("staffLogout", Json.of("token", token)), null); return; }
                res.json(404, Json.of("ok", false, "message", "Not found"), null);
                return;
            }

            if (m.equals("GET") && path.equals("/favicon.ico")) { res.send(204, null, new byte[0], null); return; }
            res.json(404, Json.of("ok", false, "message", "Not found"), null);
        } catch (IllegalArgumentException e) {
            if (!res.started()) res.json(400, Json.of("ok", false, "message", "Bad request"), null);
        }
    }
}
