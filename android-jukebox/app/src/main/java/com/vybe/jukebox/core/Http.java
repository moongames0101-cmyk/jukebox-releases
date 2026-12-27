package com.vybe.jukebox.core;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.InetAddress;
import java.net.InetSocketAddress;
import java.net.ServerSocket;
import java.net.Socket;
import java.net.SocketException;
import java.net.URL;
import java.net.URLDecoder;
import java.nio.charset.StandardCharsets;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.SynchronousQueue;
import java.util.concurrent.ThreadPoolExecutor;
import java.util.concurrent.TimeUnit;

/**
 * A small web server and a web client, in plain Java (Android has no built-in server).
 * One request per connection, which is all the jukebox needs: the screen's files and calls on the
 * phone itself, and the phone pages on the Wi-Fi.
 */
public final class Http {
    private Http() {}

    public interface Handler {
        void handle(Request req, Response res) throws Exception;
    }

    public static final class Request {
        public String method = "GET";
        public String path = "/";
        public String rawQuery = "";
        public final Map<String, String> query = new LinkedHashMap<>();
        /** Header names in lower case */
        public final Map<String, String> headers = new LinkedHashMap<>();
        public String remote = "";
        public byte[] body = new byte[0];

        public String header(String name) {
            String v = headers.get(name.toLowerCase(Locale.ROOT));
            return v == null ? "" : v;
        }

        public String param(String name) {
            String v = query.get(name);
            return v == null ? "" : v;
        }

        public String bodyText() {
            return new String(body, StandardCharsets.UTF_8);
        }
    }

    public static final class Response {
        private final OutputStream out;
        private boolean started = false;
        private volatile boolean closed = false;

        Response(OutputStream out) { this.out = out; }

        public boolean started() { return started; }
        public boolean closed() { return closed; }

        /** Status line and headers; the body follows with body() (or nothing) */
        public void head(int status, Map<String, String> headers) throws IOException {
            if (started) return;
            started = true;
            StringBuilder b = new StringBuilder("HTTP/1.1 ").append(status).append(' ').append(reason(status)).append("\r\n");
            boolean hasConn = false;
            for (Map.Entry<String, String> e : headers.entrySet()) {
                if (e.getValue() == null) continue;
                if (e.getKey().equalsIgnoreCase("connection")) hasConn = true;
                b.append(e.getKey()).append(": ").append(e.getValue()).append("\r\n");
            }
            if (!hasConn) b.append("Connection: close\r\n");
            b.append("\r\n");
            write(b.toString().getBytes(StandardCharsets.ISO_8859_1));
        }

        public void write(byte[] data) throws IOException { write(data, 0, data.length); }

        public void write(byte[] data, int off, int len) throws IOException {
            try {
                out.write(data, off, len);
            } catch (IOException e) {
                closed = true;
                throw e;
            }
        }

        public void flush() throws IOException {
            try { out.flush(); } catch (IOException e) { closed = true; throw e; }
        }

        public void send(int status, String type, byte[] body, Map<String, String> extra) throws IOException {
            Map<String, String> h = new LinkedHashMap<>();
            if (type != null) h.put("Content-Type", type);
            h.put("Content-Length", String.valueOf(body.length));
            if (extra != null) h.putAll(extra);
            head(status, h);
            write(body);
        }

        public void json(int status, Object body, Map<String, String> extra) throws IOException {
            Map<String, String> h = new LinkedHashMap<>();
            h.put("Cache-Control", "no-store");
            h.put("X-Content-Type-Options", "nosniff");
            if (extra != null) h.putAll(extra);
            send(status, "application/json; charset=utf-8", Json.stringify(body).getBytes(StandardCharsets.UTF_8), h);
        }
    }

    public static final class Server {
        private final ServerSocket socket;
        private final ExecutorService pool;
        private final Handler handler;
        private final int maxBody;
        private volatile boolean running = true;

        /** Starts listening straight away (port 0: any free port). Throws if the port is taken. */
        public Server(String host, int port, int maxBody, Handler handler) throws IOException {
            this.handler = handler;
            this.maxBody = maxBody;
            socket = new ServerSocket();
            socket.setReuseAddress(true);
            socket.bind(new InetSocketAddress(InetAddress.getByName(host), port), 64);
            pool = new ThreadPoolExecutor(2, 96, 30, TimeUnit.SECONDS, new SynchronousQueue<>(), r -> {
                Thread t = new Thread(r, "jukebox-http");
                t.setDaemon(true);
                return t;
            }, new ThreadPoolExecutor.DiscardPolicy());
            Thread accept = new Thread(this::acceptLoop, "jukebox-http-accept");
            accept.setDaemon(true);
            accept.start();
        }

        public int port() { return socket.getLocalPort(); }

        public void stop() {
            running = false;
            try { socket.close(); } catch (IOException ignored) { }
            pool.shutdownNow();
        }

        private void acceptLoop() {
            while (running) {
                try {
                    Socket s = socket.accept();
                    pool.execute(() -> serve(s));
                } catch (IOException e) {
                    if (!running) return;
                }
            }
        }

        private void serve(Socket s) {
            try (Socket c = s) {
                c.setSoTimeout(20000);
                c.setTcpNoDelay(true);
                InputStream in = c.getInputStream();
                Request req = readRequest(in, c, maxBody);
                if (req == null) return;
                c.setSoTimeout(0); // answers can take as long as they take (a song streams for minutes)
                Response res = new Response(c.getOutputStream());
                try {
                    handler.handle(req, res);
                    if (!res.started) res.send(204, null, new byte[0], null);
                    res.flush();
                } catch (SocketException e) {
                    // the other end went away (a phone left, the player seeked): nothing to answer
                } catch (Exception e) {
                    if (!res.started && !res.closed) {
                        try { res.json(500, Json.of("ok", false, "message", "The jukebox hit a snag. Please try again."), null); } catch (IOException ignored) { }
                    }
                }
            } catch (IOException ignored) {
            }
        }
    }

    static Request readRequest(InputStream in, Socket c, int maxBody) throws IOException {
        String head = readHead(in);
        if (head == null) return null;
        String[] lines = head.split("\r\n");
        String[] first = lines[0].split(" ");
        if (first.length < 2) return null;
        Request r = new Request();
        r.method = first[0].toUpperCase(Locale.ROOT);
        String target = first[1];
        int q = target.indexOf('?');
        r.path = decode(q >= 0 ? target.substring(0, q) : target);
        r.rawQuery = q >= 0 ? target.substring(q + 1) : "";
        for (String part : r.rawQuery.split("&")) {
            if (part.isEmpty()) continue;
            int eq = part.indexOf('=');
            String k = decodeQuery(eq >= 0 ? part.substring(0, eq) : part);
            if (!r.query.containsKey(k)) r.query.put(k, eq >= 0 ? decodeQuery(part.substring(eq + 1)) : "");
        }
        for (int i = 1; i < lines.length; i++) {
            int colon = lines[i].indexOf(':');
            if (colon > 0) r.headers.put(lines[i].substring(0, colon).trim().toLowerCase(Locale.ROOT), lines[i].substring(colon + 1).trim());
        }
        InetAddress a = c.getInetAddress();
        r.remote = a == null ? "" : a.getHostAddress();
        long len = 0;
        try { len = Long.parseLong(r.header("content-length").isEmpty() ? "0" : r.header("content-length")); } catch (NumberFormatException ignored) { }
        if (len > maxBody) {
            r.body = null; // too big: the handler answers that
            return r;
        }
        if (len > 0) {
            byte[] body = new byte[(int) len];
            int got = 0;
            while (got < len) {
                int n = in.read(body, got, (int) len - got);
                if (n < 0) break;
                got += n;
            }
            r.body = body;
        }
        return r;
    }

    private static String readHead(InputStream in) throws IOException {
        ByteArrayOutputStream b = new ByteArrayOutputStream();
        int state = 0;
        while (b.size() < 16384) {
            int c = in.read();
            if (c < 0) return b.size() == 0 ? null : null;
            b.write(c);
            if ((state == 0 || state == 2) && c == '\r') state++;
            else if ((state == 1 || state == 3) && c == '\n') state++;
            else state = c == '\r' ? 1 : 0;
            if (state == 4) {
                String s = b.toString("ISO-8859-1");
                return s.substring(0, s.length() - 4);
            }
        }
        return null;
    }

    /** A value in a web address's query: "+" is a space there (as in the browser's URLSearchParams) */
    public static String decodeQuery(String s) {
        try {
            return URLDecoder.decode(s, "UTF-8");
        } catch (Exception e) {
            return s;
        }
    }

    /** A web address's path: "+" stays a plus */
    public static String decode(String s) {
        try {
            return URLDecoder.decode(s.replace("+", "%2B"), "UTF-8");
        } catch (Exception e) {
            return s;
        }
    }

    public static String encode(String s) {
        try {
            return java.net.URLEncoder.encode(s, "UTF-8").replace("+", "%20");
        } catch (Exception e) {
            return s;
        }
    }

    static String reason(int status) {
        switch (status) {
            case 200: return "OK";
            case 204: return "No Content";
            case 206: return "Partial Content";
            case 302: return "Found";
            case 400: return "Bad Request";
            case 403: return "Forbidden";
            case 404: return "Not Found";
            case 413: return "Payload Too Large";
            case 416: return "Range Not Satisfiable";
            case 429: return "Too Many Requests";
            case 500: return "Internal Server Error";
            case 502: return "Bad Gateway";
            default: return "Status";
        }
    }

    // ── The web client

    public static final class Fetched implements AutoCloseable {
        public final int status;
        /** Header names in lower case */
        public final Map<String, String> headers = new LinkedHashMap<>();
        public final InputStream body;
        private final HttpURLConnection conn;

        Fetched(HttpURLConnection conn) throws IOException {
            this.conn = conn;
            this.status = conn.getResponseCode();
            for (Map.Entry<String, List<String>> e : conn.getHeaderFields().entrySet()) {
                if (e.getKey() != null && !e.getValue().isEmpty()) headers.put(e.getKey().toLowerCase(Locale.ROOT), e.getValue().get(0));
            }
            InputStream b;
            try { b = conn.getInputStream(); } catch (IOException e) { b = conn.getErrorStream(); }
            this.body = b != null ? b : new java.io.ByteArrayInputStream(new byte[0]);
        }

        public boolean ok() { return status >= 200 && status < 300; }

        public String header(String name) {
            String v = headers.get(name.toLowerCase(Locale.ROOT));
            return v == null ? "" : v;
        }

        public byte[] bytes(int limit) throws IOException {
            ByteArrayOutputStream out = new ByteArrayOutputStream();
            byte[] buf = new byte[16384];
            int n;
            while ((n = body.read(buf)) > 0) {
                out.write(buf, 0, n);
                if (out.size() > limit) throw new IOException("too big");
            }
            return out.toByteArray();
        }

        public String text() throws IOException {
            return new String(bytes(8 * 1024 * 1024), StandardCharsets.UTF_8);
        }

        public Object json() throws IOException {
            return Json.parse(text());
        }

        @Override
        public void close() {
            try { body.close(); } catch (IOException ignored) { }
            conn.disconnect();
        }
    }

    public static Fetched fetch(String url, String method, Map<String, String> headers, byte[] body, int timeoutMs) throws IOException {
        HttpURLConnection c = (HttpURLConnection) new URL(url).openConnection();
        c.setRequestMethod(method == null ? "GET" : method);
        c.setConnectTimeout(timeoutMs);
        c.setReadTimeout(timeoutMs);
        c.setInstanceFollowRedirects(true);
        c.setUseCaches(false);
        if (headers != null) for (Map.Entry<String, String> e : headers.entrySet()) c.setRequestProperty(e.getKey(), e.getValue());
        if (body != null) {
            c.setDoOutput(true);
            c.setFixedLengthStreamingMode(body.length);
            try (OutputStream o = c.getOutputStream()) { o.write(body); }
        }
        return new Fetched(c);
    }

    public static Fetched get(String url, Map<String, String> headers, int timeoutMs) throws IOException {
        return fetch(url, "GET", headers, null, timeoutMs);
    }

    public static Map<String, String> headers(String... kv) {
        Map<String, String> m = new LinkedHashMap<>();
        for (int i = 0; i + 1 < kv.length; i += 2) m.put(kv[i], kv[i + 1]);
        return m;
    }
}
