package com.vybe.jukebox.core;

import java.io.File;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.StandardCopyOption;
import java.security.SecureRandom;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collections;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.Callable;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.CopyOnWriteArrayList;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.TimeUnit;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * The jukebox's behind-the-scenes side, in plain Java: what the PC jukebox's Electron main process
 * (electron/main.cjs) does, for the same jukebox screen.
 *
 * The screen talks to it through a small server on the device itself (127.0.0.1): calls go to
 * /ipc/&lt;name&gt; and come back as JSON, and messages for the screen (a phone request, an update)
 * arrive over /ipc/events. The screen's adapter (assets/screen/jukebox-shim.js) turns these back
 * into the window.jukeboxElectron the screen was written for. Songs stream from /stream?v=….
 * Android-only things (the window, updates, the device) go through Platform.
 */
public final class Jukebox {

    /** What only the app around the jukebox can do */
    public interface Platform {
        File dataDir();
        String version();
        String deviceName();
        Map<String, Object> systemInfo();
        boolean isFullscreen();
        boolean setFullscreen(boolean on);
        void minimize();
        void close();
        void relaunch();
        /** Reload the screen with ?recover=1: carries on with the song that was playing */
        void reloadScreen();
        Map<String, Object> appUpdateState();
        Map<String, Object> checkForUpdate();
        Map<String, Object> installUpdate();
    }

    private static final long STREAM_CACHE_MS = 60L * 60 * 1000;
    private static final Pattern VIDEO_ID = Pattern.compile("^[\\w-]{11}$");

    private final Platform platform;
    private final Youtube youtube;
    private final Assets assets;
    private final String key;
    private final ExecutorService work = Executors.newCachedThreadPool(r -> {
        Thread t = new Thread(r, "jukebox-work");
        t.setDaemon(true);
        return t;
    });
    private Http.Server screenServer;
    private final PhoneServer phone;
    private final Fleet.Reporter ownerReport;
    private final AudioSender sendAudio;

    private final List<Http.Response> listeners = new CopyOnWriteArrayList<>();
    private final Map<String, CompletableFuture<Object>> pendingRemote = new ConcurrentHashMap<>();
    private final Map<String, Object[]> streamCache = Collections.synchronizedMap(new LinkedHashMap<>()); // id → [Audio, at]
    private final Map<String, CompletableFuture<Youtube.Audio>> streamLookups = new ConcurrentHashMap<>();
    private final Map<String, Object> lyricsCache = Collections.synchronizedMap(new LinkedHashMap<>());
    private final List<Map<String, Object>> pendingHealth = Collections.synchronizedList(new ArrayList<>());
    private volatile long lastHeartbeat = 0;
    private String jukeboxIdCache = null;
    private Thread weekly;

    public Jukebox(Platform platform, Youtube youtube, Assets assets) {
        this.platform = platform;
        this.youtube = youtube;
        this.assets = assets;
        byte[] k = new byte[18];
        new SecureRandom().nextBytes(k);
        this.key = java.util.Base64.getUrlEncoder().withoutPadding().encodeToString(k);
        this.sendAudio = new AudioSender((videoId, refused, old) -> {
            if (refused && old != null && old.client != null && !old.client.isEmpty()) {
                youtube.setAside(old.client);
                synchronized (streamCache) {
                    streamCache.values().removeIf(hit -> old.client.equals(((Youtube.Audio) hit[0]).client));
                }
            }
            return audioFor(videoId, true);
        });
        this.phone = new PhoneServer(this::askScreen, assets, this::about,
                (videoId, req, res) -> {
                    Youtube.Audio a;
                    try { a = audioFor(videoId, false); } catch (Exception e) { a = audioOrNull(videoId); }
                    if (a == null || a.url == null) {
                        res.send(404, "text/plain", "No audio for that song".getBytes(StandardCharsets.UTF_8), null);
                        return;
                    }
                    sendAudio.send(req, res, videoId, a);
                },
                this::infoChanged);
        this.ownerReport = new Fleet.Reporter(() -> {
            Map<String, Object> info = phone.info();
            Map<String, Object> s = about();
            Map<String, Object> internet = Json.obj(info.get("internet"));
            s.put("local", info.get("localUrl"));
            s.put("internet", internet == null ? null : internet.get("url"));
            return s;
        }, () -> {
            Map<String, Object> s = readSettings();
            return s == null || !Boolean.FALSE.equals(s.get("ownerCanSee"));
        }, null, null);
        phone.setAccessKey(PhoneServer.newAccessKey());
    }

    /** A new Wi-Fi address or link: tell the screen, and the owner */
    private void infoChanged() {
        emit("remote-info-changed", remoteInfo());
        Fleet.Reporter r = ownerReport;
        if (r != null) r.changed();
    }

    /** Starts the screen's server, the phone server and the owner check-ins */
    public void start() throws IOException {
        screenServer = new Http.Server("127.0.0.1", 0, 16 * 1024 * 1024, this::handleScreen);
        ownerReport.start();
        syncPhoneRequests(readSettings());
        weekly = new Thread(() -> {
            try {
                while (true) {
                    Thread.sleep(60L * 60 * 1000);
                    checkWeeklyUpdateDue();
                }
            } catch (InterruptedException ignored) {
            }
        }, "weekly-catalogue");
        weekly.setDaemon(true);
        weekly.start();
    }

    public void stop() {
        if (weekly != null) weekly.interrupt();
        ownerReport.stop();
        phone.stop();
        if (screenServer != null) screenServer.stop();
        work.shutdownNow();
    }

    /** The tests switch this off: they must never post to the real owner's list */
    public void reportToOwner(boolean on) { ownerReport.allowed = on; }

    /** Where the screen's adapter finds this side: {"base":"http://127.0.0.1:…","key":"…"} */
    public String endpointJson() {
        return Json.stringify(Json.of("base", "http://127.0.0.1:" + screenServer.port(), "key", key));
    }

    public int screenPort() { return screenServer.port(); }

    public String key() { return key; }

    /** When the screen last said "still here" (every 5 seconds): the app restarts a frozen screen */
    public long lastHeartbeat() { return lastHeartbeat; }

    /** Something the app fixed by itself, for the screen's health report (Admin → Health) */
    public void noteHealth(String kind, String message, String fixed) {
        pendingHealth.add(Json.of("at", System.currentTimeMillis(), "kind", kind, "message", message, "fixed", fixed));
        while (pendingHealth.size() > 50) pendingHealth.remove(0);
    }

    // ── Files

    File file(String name) {
        File dir = platform.dataDir();
        if (!dir.exists()) dir.mkdirs();
        return new File(dir, name);
    }

    String readText(String name) {
        try {
            File f = file(name);
            return f.exists() ? new String(Files.readAllBytes(f.toPath()), StandardCharsets.UTF_8) : null;
        } catch (IOException e) {
            return null;
        }
    }

    /** Written to a temporary file first, so a crash never leaves half a file */
    void writeText(String name, String text) throws IOException {
        File f = file(name);
        File tmp = new File(f.getPath() + ".tmp");
        Files.write(tmp.toPath(), text.getBytes(StandardCharsets.UTF_8));
        Files.move(tmp.toPath(), f.toPath(), StandardCopyOption.REPLACE_EXISTING);
    }

    public Map<String, Object> readSettings() {
        try {
            String t = readText("jukebox-settings.json");
            return t == null ? null : Json.obj(Json.parse(t));
        } catch (Exception e) {
            return null;
        }
    }

    synchronized String jukeboxId() {
        if (jukeboxIdCache != null) return jukeboxIdCache;
        String t = readText("jukebox-id.txt");
        jukeboxIdCache = t == null ? "" : t.trim();
        if (!jukeboxIdCache.matches("^[a-z0-9-]{8,64}$")) {
            jukeboxIdCache = UUID.randomUUID().toString();
            try { writeText("jukebox-id.txt", jukeboxIdCache); } catch (IOException ignored) { }
        }
        return jukeboxIdCache;
    }

    /** This jukebox: a lasting id, its name (Admin → VYBE Control app, else the device's name) and version */
    public Map<String, Object> about() {
        Map<String, Object> s = readSettings();
        String name = Json.str(s, "jukeboxName").trim();
        if (name.isEmpty()) name = platform.deviceName();
        if (name.length() > 60) name = name.substring(0, 60);
        return Json.of("id", jukeboxId(), "name", name, "version", platform.version());
    }

    // ── Messages to the screen (/ipc/events, read by the adapter as EventSource)

    public void emit(String channel, Object data) {
        byte[] msg = ("data: " + Json.stringify(Json.of("channel", channel, "data", data)) + "\n\n").getBytes(StandardCharsets.UTF_8);
        for (Http.Response r : listeners) {
            try {
                synchronized (r) {
                    r.write(msg);
                    r.flush();
                }
            } catch (IOException e) {
                listeners.remove(r);
            }
        }
    }

    /** Phone requests are answered by the screen, so phones use the same search and queue */
    Map<String, Object> askScreen(String type, Map<String, Object> payload) {
        if (listeners.isEmpty()) return Json.of("ok", false, "message", "The jukebox is starting up. Try again in a moment.");
        String id = UUID.randomUUID().toString();
        CompletableFuture<Object> done = new CompletableFuture<>();
        pendingRemote.put(id, done);
        emit("remote-request", Json.of("id", id, "type", type, "payload", payload));
        try {
            Map<String, Object> r = Json.obj(done.get(15, TimeUnit.SECONDS));
            return r == null ? Json.of("ok", false) : r;
        } catch (Exception e) {
            return Json.of("ok", false, "message", "The jukebox took too long to answer. Please try again.");
        } finally {
            pendingRemote.remove(id);
        }
    }

    // ── Phone requests

    Map<String, Object> remoteInfo() {
        return phone.info();
    }

    void syncPhoneRequests(Map<String, Object> settings) {
        // The Wi-Fi server stays up even with phone requests off: the owner's VYBE Control app uses it
        // (PIN-protected). Customers then see "requests are paused".
        work.execute(phone::start);
        // Requests from anywhere (the internet link) aren't on Android yet
        phone.setInternet("off", null, null);
    }

    void checkWeeklyUpdateDue() {
        Map<String, Object> s = readSettings();
        if (s == null || !Json.bool(s, "autoUpdateEnabled")) return;
        long last = 0;
        try { last = java.time.Instant.parse(Json.str(s, "lastUpdateTime")).toEpochMilli(); } catch (Exception ignored) { }
        double days = Json.num(s, "updateIntervalDays");
        long interval = (long) ((days > 0 ? days : 7) * 24 * 60 * 60 * 1000);
        long now = System.currentTimeMillis();
        if (now - last >= interval) emit("scheduled-update-triggered", Json.of("timestamp", now, "reason", "Automated 7-day scheduled weekly catalog update"));
    }

    // ── Songs

    /** Best audio file per video, remembered for an hour; one YouTube lookup per video at a time */
    Youtube.Audio audioFor(String videoId, boolean fresh) throws Exception {
        if (!fresh) {
            Object[] hit = streamCache.get(videoId);
            if (hit != null && System.currentTimeMillis() - (Long) hit[1] < STREAM_CACHE_MS) return (Youtube.Audio) hit[0];
            CompletableFuture<Youtube.Audio> running = streamLookups.get(videoId);
            if (running != null) return running.get(30, TimeUnit.SECONDS);
        }
        CompletableFuture<Youtube.Audio> lookup = new CompletableFuture<>();
        if (!fresh) {
            CompletableFuture<Youtube.Audio> other = streamLookups.putIfAbsent(videoId, lookup);
            if (other != null) return other.get(30, TimeUnit.SECONDS);
        }
        try {
            Youtube.Audio a = youtube.audio(videoId);
            if (a != null && a.url != null) {
                synchronized (streamCache) {
                    streamCache.put(videoId, new Object[]{a, System.currentTimeMillis()});
                    if (streamCache.size() > 150) streamCache.remove(streamCache.keySet().iterator().next());
                }
            }
            lookup.complete(a);
            return a;
        } catch (Exception e) {
            lookup.completeExceptionally(e);
            throw e;
        } finally {
            if (!fresh) streamLookups.remove(videoId, lookup);
        }
    }

    private Youtube.Audio audioOrNull(String videoId) {
        try { return audioFor(videoId, true); } catch (Exception e) { return null; }
    }

    <T> T withTimeout(Callable<T> task, long ms) throws Exception {
        Future<T> f = work.submit(task);
        try {
            return f.get(ms, TimeUnit.MILLISECONDS);
        } catch (java.util.concurrent.TimeoutException e) {
            f.cancel(true);
            throw new Exception("timed out");
        } catch (java.util.concurrent.ExecutionException e) {
            throw e.getCause() instanceof Exception ? (Exception) e.getCause() : e;
        }
    }

    private List<Youtube.Video> searchBoth(String a, String b, int limit, long ms) throws Exception {
        Future<List<Youtube.Video>> fa = a == null ? null : work.submit(() -> youtube.search(a, limit));
        Future<List<Youtube.Video>> fb = work.submit(() -> youtube.search(b, limit));
        List<Youtube.Video> out = new ArrayList<>();
        Exception last = null;
        int failed = 0;
        for (Future<List<Youtube.Video>> f : Arrays.asList(fa, fb)) {
            if (f == null) continue;
            try {
                List<Youtube.Video> r = f.get(ms, TimeUnit.MILLISECONDS);
                if (r != null) out.addAll(r);
            } catch (Exception e) {
                f.cancel(true);
                failed++;
                last = e instanceof java.util.concurrent.ExecutionException && e.getCause() instanceof Exception ? (Exception) e.getCause() : e;
            }
        }
        if (failed == (fa == null ? 1 : 2)) throw last;
        return out;
    }

    private static List<String> strings(Object o) {
        List<String> out = new ArrayList<>();
        List<Object> a = Json.arr(o);
        if (a != null) for (Object x : a) if (x instanceof String) out.add((String) x);
        return out;
    }

    Map<String, Object> searchForSong(Map<String, Object> p) {
        String title = Json.str(p, "title"), artist = Json.str(p, "artist"), apiKey = Json.str(p, "youtubeApiKey");
        long duration = (long) Json.num(p, "duration");
        String query = artist + " " + title + " official audio";
        // Videos the song checker or the watchdog found to be wrong or broken are never picked again
        Set<String> skip = new HashSet<>(strings(p.get("avoid")));
        try {
            // 1. The YouTube Data API, if the owner gave a key
            if (!apiKey.isEmpty()) {
                try (Http.Fetched res = Http.get("https://www.googleapis.com/youtube/v3/search?part=snippet&type=video&videoCategoryId=10&maxResults=8&q=" + Http.encode(query) + "&key=" + Http.encode(apiKey), null, 10000)) {
                    if (res.ok()) {
                        List<Youtube.Video> found = new ArrayList<>();
                        List<Object> items = Json.arr(Json.obj(res.json()).get("items"));
                        if (items != null) for (Object it : items) {
                            Map<String, Object> item = Json.obj(it);
                            Map<String, Object> id = Json.obj(item.get("id"));
                            Map<String, Object> sn = Json.obj(item.get("snippet"));
                            if (id != null && sn != null && !Json.str(id, "videoId").isEmpty()) found.add(new Youtube.Video(Json.str(id, "videoId"), Json.str(sn, "title"), Json.str(sn, "channelTitle"), 0));
                        }
                        Map<String, Object> best = YoutubeSearch.bestMatch(found, title, artist, 0, skip);
                        if (best != null) return Json.of("success", true, "videoId", best.get("videoId"));
                    }
                } catch (Exception ignored) {
                }
            }
            // 2. The best version on YouTube: the audio-only upload at the right length, never live/sped-up/karaoke
            for (String q : Arrays.asList(artist + " " + title + " audio", artist + " " + title)) {
                try {
                    List<Youtube.Video> found = withTimeout(() -> youtube.search(q, 12), 8000);
                    Map<String, Object> best = YoutubeSearch.bestMatch(found, title, artist, duration, skip);
                    if (best != null) return Json.of("success", true, "videoId", best.get("videoId"));
                } catch (Exception ignored) {
                }
            }
            // 3. The first usable result
            for (Youtube.Video v : withTimeout(() -> youtube.search(query, 5), 10000)) {
                if (v != null && v.id != null && !skip.contains(v.id)) return Json.of("success", true, "videoId", v.id);
            }
        } catch (Exception ignored) {
        }
        return Json.of("success", false, "error", "Could not find video for: " + query);
    }

    Map<String, Object> searchYoutube(Map<String, Object> p) {
        try {
            String q = Json.str(p, "query").trim();
            if (q.length() > 100) q = q.substring(0, 100);
            if (q.isEmpty()) return Json.of("ok", true, "songs", new ArrayList<>());
            int lim = (int) Math.min(40, Json.num(p, "limit") > 0 ? Json.num(p, "limit") : 30);
            // Audio-only uploads: a second search for the audio versions finds album tracks that never had a video
            String audioQ = Pattern.compile("\\baudio\\b", Pattern.CASE_INSENSITIVE).matcher(q).find() ? null : q + " audio";
            List<Youtube.Video> results = searchBoth(audioQ, q, lim, 10000);
            List<Map<String, Object>> songs = YoutubeSearch.songsFromResults(results, q, true);
            return Json.of("ok", true, "songs", songs.subList(0, Math.min(50, songs.size())));
        } catch (Exception e) {
            return Json.of("ok", false, "message", String.valueOf(e.getMessage()), "songs", new ArrayList<>());
        }
    }

    Map<String, Object> songCandidates(Map<String, Object> p) {
        try {
            String title = Json.str(p, "title"), artist = Json.str(p, "artist");
            List<Youtube.Video> found = searchBoth(artist + " " + title + " audio", artist + " " + title, 15, 10000);
            List<YoutubeSearch.Ranked> ranked = YoutubeSearch.rankMatches(found, title, artist, (long) Json.num(p, "duration"), strings(p.get("avoid")));
            List<Object> out = new ArrayList<>();
            for (YoutubeSearch.Ranked r : ranked.subList(0, Math.min(6, ranked.size()))) {
                out.add(Json.of("videoId", r.song.get("videoId"), "title", r.song.get("rawTitle"), "channel", r.channel, "duration", r.song.get("duration"),
                        "topic", r.song.get("topic"), "official", r.song.get("official"), "views", r.song.get("views"), "score", Math.round(r.score)));
            }
            return Json.of("ok", true, "candidates", out);
        } catch (Exception e) {
            return Json.of("ok", false, "message", String.valueOf(e.getMessage()), "candidates", new ArrayList<>());
        }
    }

    Map<String, Object> channelVideos(Object input) {
        String raw = String.valueOf(input == null ? "" : input).trim();
        if (raw.isEmpty()) return Json.of("ok", false, "message", "That doesn’t look like a YouTube channel link.");
        try {
            Youtube.Channel c = withTimeout(() -> youtube.channel(raw), 60000);
            List<Object> videos = new ArrayList<>();
            Set<String> seen = new HashSet<>();
            for (Youtube.ChannelVideo v : c.videos) {
                if (v.videoId == null || seen.contains(v.videoId)) continue;
                if (v.duration != 0 && v.duration < 30) continue; // Shorts and jingles
                seen.add(v.videoId);
                videos.add(Json.of("videoId", v.videoId, "title", v.title, "duration", v.duration, "published", v.published, "thumbnail", v.thumbnail, "live", false));
            }
            if (videos.isEmpty()) return Json.of("ok", false, "message", "Couldn't load the channel's videos (no videos).");
            return Json.of("ok", true, "channelId", c.channelId, "channelName", c.name, "avatar", c.avatar, "source", "web", "videos", videos);
        } catch (Exception e) {
            return Json.of("ok", false, "message", "Couldn't load the channel's videos (" + e.getMessage() + ").");
        }
    }

    // ── The screen's server

    void handleScreen(Http.Request req, Http.Response res) throws Exception {
        String path = req.path;
        if (path.equals("/stream")) { stream(req, res); return; }
        if (path.startsWith("/ipc/")) {
            Map<String, String> cors = Http.headers("Access-Control-Allow-Origin", "*");
            if (!key.equals(req.param("k"))) { res.json(403, Json.of("ok", false), cors); return; }
            String channel = path.substring(5);
            if (channel.equals("events")) { events(res); return; }
            if (req.body == null) { res.json(413, Json.of("ok", false), cors); return; }
            List<Object> args = Json.arr(Json.parse(req.bodyText().isEmpty() ? "[]" : req.bodyText()));
            Object result = call(channel, args == null ? new ArrayList<>() : args);
            res.json(200, Json.of("r", result), cors);
            return;
        }
        // The screen's own files (the app loads them straight from its assets; the tests load them from here)
        String file = path.equals("/") ? "index.html" : path.substring(1);
        if (file.contains("..")) { res.send(404, null, new byte[0], null); return; }
        byte[] body;
        try { body = assets.read("screen/" + file); } catch (IOException e) { res.send(404, "text/plain", "Not found".getBytes(StandardCharsets.UTF_8), null); return; }
        res.send(200, contentType(file), body, Http.headers("Cache-Control", "no-cache"));
    }

    static String contentType(String file) {
        String f = file.toLowerCase();
        if (f.endsWith(".html")) return "text/html; charset=utf-8";
        if (f.endsWith(".js")) return "text/javascript; charset=utf-8";
        if (f.endsWith(".css")) return "text/css; charset=utf-8";
        if (f.endsWith(".png")) return "image/png";
        if (f.endsWith(".jpg") || f.endsWith(".jpeg")) return "image/jpeg";
        if (f.endsWith(".svg")) return "image/svg+xml";
        if (f.endsWith(".ico")) return "image/x-icon";
        if (f.endsWith(".woff2")) return "font/woff2";
        if (f.endsWith(".mp4")) return "video/mp4";
        if (f.endsWith(".json")) return "application/json";
        if (f.endsWith(".wav")) return "audio/wav";
        if (f.endsWith(".mp3")) return "audio/mpeg";
        return "application/octet-stream";
    }

    private void events(Http.Response res) throws IOException {
        res.head(200, Http.headers("Content-Type", "text/event-stream", "Cache-Control", "no-store", "Access-Control-Allow-Origin", "*"));
        res.write(": hello\n\n".getBytes(StandardCharsets.UTF_8));
        res.flush();
        listeners.add(res);
        try {
            // Keep the line open (and notice when the screen goes): a comment every 15 seconds
            while (!res.closed()) {
                Thread.sleep(15000);
                synchronized (res) {
                    res.write(": still here\n\n".getBytes(StandardCharsets.UTF_8));
                    res.flush();
                }
            }
        } catch (InterruptedException | IOException ignored) {
        } finally {
            listeners.remove(res);
        }
    }

    private void stream(Http.Request req, Http.Response res) throws Exception {
        String videoId = req.param("v");
        Map<String, String> cors = Http.headers("Access-Control-Allow-Origin", "*");
        if (videoId.isEmpty()) { res.send(400, "text/plain", "Missing video id".getBytes(StandardCharsets.UTF_8), cors); return; }
        Youtube.Audio a;
        try {
            a = audioFor(videoId, "1".equals(req.param("fresh")));
        } catch (Exception e) {
            // A hiccup looking it up: ask YouTube once more before giving up on this copy of the song
            a = audioOrNull(videoId);
        }
        if (a == null || a.url == null) { res.send(404, "text/plain", "No audio format found".getBytes(StandardCharsets.UTF_8), cors); return; }
        sendAudio.send(req, res, videoId, a);
    }

    // ── Calls from the screen (the same names as the PC jukebox's preload.cjs)

    Object call(String channel, List<Object> args) throws Exception {
        Object a0 = args.isEmpty() ? null : args.get(0);
        Map<String, Object> p = Json.obj(a0);
        switch (channel) {
            case "get-settings": return readSettings();
            case "save-settings": {
                try {
                    writeText("jukebox-settings.json", Json.stringify(a0));
                    syncPhoneRequests(p);
                    ownerReport.changed(); // the name, or "let the owner see this jukebox", may have changed
                    return Json.of("success", true);
                } catch (Exception e) {
                    return Json.of("success", false, "error", String.valueOf(e.getMessage()));
                }
            }
            case "get-update-logs": {
                String t = readText("jukebox-update-logs.json");
                try { return t == null ? new ArrayList<>() : Json.parse(t); } catch (Exception e) { return new ArrayList<>(); }
            }
            case "save-update-logs": {
                try { writeText("jukebox-update-logs.json", Json.stringify(a0)); return Json.of("success", true); }
                catch (Exception e) { return Json.of("success", false, "error", String.valueOf(e.getMessage())); }
            }
            case "scan-local-tracks": return new ArrayList<>(); // a music folder isn't on Android yet
            case "select-directory": return null;
            case "resolve-youtube-video": {
                try {
                    for (Youtube.Video v : withTimeout(() -> youtube.search(String.valueOf(a0) + " official audio", 5), 10000)) {
                        if (v != null && v.id != null) return Json.of("videoId", v.id, "success", true);
                    }
                } catch (Exception ignored) {
                }
                return Json.of("videoId", null, "success", false);
            }
            case "get-youtube-audio-url":
                return Json.of("success", true, "url", "http://127.0.0.1:" + screenServer.port() + "/stream?v=" + Http.encode(String.valueOf(a0)));
            case "search-youtube-for-song": return searchForSong(p == null ? new LinkedHashMap<>() : p);
            case "search-youtube": return searchYoutube(p == null ? new LinkedHashMap<>() : p);
            case "warm-youtube-stream": {
                String id = String.valueOf(a0);
                if (!VIDEO_ID.matcher(id).matches()) return Json.of("ok", false);
                try {
                    Youtube.Audio a = withTimeout(() -> audioFor(id, false), 20000);
                    return Json.of("ok", a != null && a.url != null);
                } catch (Exception e) {
                    return Json.of("ok", false, "message", String.valueOf(e.getMessage()));
                }
            }
            case "song-candidates": return songCandidates(p == null ? new LinkedHashMap<>() : p);
            case "fetch-check-audio": return Lookups.checkAudio(String.valueOf(a0));
            case "ai-pick-video": return Lookups.aiPickVideo(p);
            case "ai-test-key": return Lookups.aiTestKey(p);
            case "get-lyrics": {
                String k = Json.str(p, "artist").toLowerCase() + "|" + Json.str(p, "title").toLowerCase() + "|" + Math.round(Json.num(p, "duration"));
                Object hit = lyricsCache.get(k);
                if (hit != null) return hit;
                Map<String, Object> r = Lookups.lyrics(Json.str(p, "title"), Json.str(p, "artist"), Json.num(p, "duration"));
                if (Json.bool(r, "ok") || "none".equals(r.get("reason"))) {
                    synchronized (lyricsCache) {
                        lyricsCache.put(k, r);
                        if (lyricsCache.size() > 300) lyricsCache.remove(lyricsCache.keySet().iterator().next());
                    }
                }
                return r;
            }
            case "robot-research": {
                String t = Json.str(p, "title"), ar = Json.str(p, "artist");
                return Lookups.robotResearch(t.length() > 200 ? t.substring(0, 200) : t, ar.length() > 200 ? ar.substring(0, 200) : ar);
            }
            case "robot-memory-load": return readText("robot-memory.json");
            case "robot-memory-save": {
                if (!(a0 instanceof String) || ((String) a0).length() > 8 * 1024 * 1024) return false;
                try { writeText("robot-memory.json", (String) a0); return true; } catch (IOException e) { return false; }
            }
            case "get-channel-videos": return channelVideos(a0);
            case "get-remote-info": return remoteInfo();
            case "reset-remote-link": {
                // Anyone holding the old QR code or link is cut off straight away
                phone.setAccessKey(PhoneServer.newAccessKey());
                return remoteInfo();
            }
            case "toggle-fullscreen": {
                boolean on = platform.setFullscreen(!platform.isFullscreen());
                emit("fullscreen-changed", on);
                return on;
            }
            case "is-fullscreen": return platform.isFullscreen();
            case "minimize-window": platform.minimize(); return true;
            case "close-window": platform.close(); return true;
            case "relaunch-app": platform.relaunch(); return true;
            case "get-app-update-state": return platform.appUpdateState();
            case "check-for-app-update": return platform.checkForUpdate();
            case "download-app-update": {
                Map<String, Object> r = platform.checkForUpdate();
                return Json.of("success", r.get("success"), "error", r.get("error"));
            }
            case "install-app-update": return platform.installUpdate();
            case "get-system-info": return platform.systemInfo();
            case "set-screen-scale": return Json.of("ok", true, "zoom", null); // the screen's adapter sizes it
            case "take-health-events": {
                synchronized (pendingHealth) {
                    List<Object> out = new ArrayList<>(pendingHealth);
                    pendingHealth.clear();
                    return out;
                }
            }
            case "watchdog-refresh": platform.reloadScreen(); return true;
            case "watchdog-heartbeat": lastHeartbeat = System.currentTimeMillis(); return null;
            case "remote-response": {
                CompletableFuture<Object> done = p == null ? null : pendingRemote.get(Json.str(p, "id"));
                if (done != null) done.complete(p.get("result"));
                return null;
            }
            default:
                return Json.of("ok", false, "message", "Not on Android: " + channel);
        }
    }

    /** "A 4-core tablet with 3 GB" → smooth mode, like slow PCs (the screen decides from lowEnd) */
    public static Map<String, Object> systemInfo(String cpuModel, int cores, long memoryBytes, boolean gpuAccelerated) {
        long memoryGB = Math.round(memoryBytes / (1024.0 * 1024 * 1024));
        List<String> reasons = new ArrayList<>();
        if (cores > 0 && cores <= 4) reasons.add(cores + " processor core" + (cores == 1 ? "" : "s"));
        if (!gpuAccelerated) reasons.add("no graphics acceleration");
        if (memoryGB > 0 && memoryGB < 4) reasons.add(memoryGB + " GB of memory");
        return Json.of("cpuModel", cpuModel, "cores", cores, "memoryGB", memoryGB, "gpuAccelerated", gpuAccelerated, "lowEnd", !reasons.isEmpty(), "reasons", reasons);
    }

    /** For the tests: a video id from a stream address */
    static String videoOf(String url) {
        Matcher m = Pattern.compile("/stream\\?v=([\\w-]{11})").matcher(url);
        return m.find() ? m.group(1) : null;
    }
}
