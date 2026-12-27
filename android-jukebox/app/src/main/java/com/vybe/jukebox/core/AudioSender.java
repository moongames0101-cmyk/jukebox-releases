package com.vybe.jukebox.core;

import java.io.IOException;
import java.io.InputStream;
import java.util.LinkedHashMap;
import java.util.Map;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * Sends a song's audio to the player in small pieces, each fetched with its own request (a port of
 * the PC jukebox's electron/audioStream.cjs). YouTube cuts long downloads off or slows them down; a
 * dropped piece is fetched again from where it stopped (with a fresh address if the old one expired),
 * so the song carries on instead of ending early. If YouTube refuses the file even at a fresh
 * address, the refresher is told so, and the jukebox asks another YouTube client.
 */
public final class AudioSender {
    public static final int PIECE = 2 * 1024 * 1024;
    static final String BROWSER_UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36";
    private static final Pattern RANGE = Pattern.compile("^bytes=(\\d*)-(\\d*)$");

    /** A fresh address for the song; refused: YouTube refused the file even at a fresh address */
    public interface Refresher {
        Youtube.Audio refresh(String videoId, boolean refused, Youtube.Audio old) throws Exception;
    }

    /** Fetching a piece (the tests swap this for their own) */
    public interface Fetcher {
        Http.Fetched fetch(String url, Map<String, String> headers) throws IOException;
    }

    private final Refresher refresher;
    private final Fetcher fetcher;
    private final int piece;

    public AudioSender(Refresher refresher) {
        this(refresher, (url, headers) -> Http.get(url, headers, 20000), PIECE);
    }

    public AudioSender(Refresher refresher, Fetcher fetcher, int piece) {
        this.refresher = refresher;
        this.fetcher = fetcher;
        this.piece = piece;
    }

    private static Map<String, String> upstreamHeaders(Youtube.Audio a, String range) {
        Map<String, String> h = new LinkedHashMap<>();
        h.put("User-Agent", BROWSER_UA);
        if (a.headers != null) h.putAll(a.headers);
        if (range != null && !range.isEmpty()) h.put("Range", range);
        return h;
    }

    /** The same file of the song (so its bytes can carry on where the old address stopped) */
    static boolean sameFile(Youtube.Audio next, Youtube.Audio old, long total) {
        if (next.contentLength != total) return false;
        return next.itag < 0 || old.itag < 0 || next.itag == old.itag;
    }

    public void send(Http.Request req, Http.Response res, String videoId, Youtube.Audio format) throws IOException {
        long total = format.contentLength;
        String type = format.mimeType == null ? "audio/mp4" : format.mimeType.split(";")[0];
        Matcher asked = RANGE.matcher(req.header("range").trim());
        boolean hasRange = asked.matches();

        if (total <= 0) {
            // Length unknown (rare): pass it straight through
            Http.Fetched up = fetcher.fetch(format.url, upstreamHeaders(format, req.header("range")));
            if (up.status == 403 || up.status == 410) {
                up.close();
                try {
                    Youtube.Audio fresh = refresher.refresh(videoId, false, format);
                    if (fresh != null && fresh.url != null) up = fetcher.fetch(fresh.url, upstreamHeaders(fresh, req.header("range")));
                } catch (Exception e) {
                    up = fetcher.fetch(format.url, upstreamHeaders(format, req.header("range")));
                }
            }
            try (Http.Fetched u = up) {
                Map<String, String> h = new LinkedHashMap<>();
                h.put("Access-Control-Allow-Origin", "*");
                h.put("Content-Type", type);
                h.put("Accept-Ranges", "bytes");
                if (!u.header("content-range").isEmpty()) h.put("Content-Range", u.header("content-range"));
                if (!u.header("content-length").isEmpty()) h.put("Content-Length", u.header("content-length"));
                res.head(u.status, h);
                copy(u.body, res, Long.MAX_VALUE, new long[1]);
            }
            return;
        }

        long start = hasRange && !asked.group(1).isEmpty() ? Long.parseLong(asked.group(1)) : 0;
        long end = hasRange && !asked.group(2).isEmpty() ? Math.min(Long.parseLong(asked.group(2)), total - 1) : total - 1;
        if (hasRange && asked.group(1).isEmpty() && !asked.group(2).isEmpty()) { // "the last N bytes"
            start = Math.max(0, total - Long.parseLong(asked.group(2)));
            end = total - 1;
        }
        if (start >= total || start > end) {
            Map<String, String> h = new LinkedHashMap<>();
            h.put("Access-Control-Allow-Origin", "*");
            h.put("Content-Range", "bytes */" + total);
            res.send(416, null, new byte[0], h);
            return;
        }
        Map<String, String> h = new LinkedHashMap<>();
        h.put("Access-Control-Allow-Origin", "*");
        h.put("Content-Type", type);
        h.put("Accept-Ranges", "bytes");
        h.put("Content-Length", String.valueOf(end - start + 1));
        if (hasRange) h.put("Content-Range", "bytes " + start + "-" + end + "/" + total);
        res.head(hasRange ? 206 : 200, h);

        long pos = start;
        int failures = 0;
        boolean expired = false;
        int refusals = 0; // refused (403/410) in a row, without progress
        long[] sent = new long[1]; // counted as it goes, so a piece cut off part way carries on from the right byte
        while (pos <= end && !res.closed()) {
            long before = pos;
            long pieceEnd = Math.min(pos + piece - 1, end);
            sent[0] = 0;
            try (Http.Fetched up = fetcher.fetch(format.url, upstreamHeaders(format, "bytes=" + pos + "-" + pieceEnd))) {
                if (up.status == 403 || up.status == 410) throw new IOException("address expired (" + up.status + ")");
                if (up.status != 206 && !(up.status == 200 && pos == 0)) throw new IOException("HTTP " + up.status);
                copy(up.body, res, end - pos + 1, sent);
            } catch (IOException e) {
                if (res.closed()) break; // the player moved on or seeked elsewhere
                if (String.valueOf(e.getMessage()).contains("expired")) { expired = true; refusals++; }
            } finally {
                pos += sent[0];
            }
            if (pos == before) {
                // No progress: wait a moment and try again, with a fresh address if the old one expired
                failures++;
                if (failures > 5) break;
                try { Thread.sleep(300L * failures); } catch (InterruptedException ie) { break; }
                if (expired || failures >= 2) {
                    expired = false;
                    Youtube.Audio next = null;
                    try { next = refresher.refresh(videoId, refusals >= 2, format); } catch (Exception ignored) { }
                    if (next != null && next.url != null) {
                        if (!sameFile(next, format, total)) break; // another file of the song: end here, the player reloads it
                        format = next;
                    }
                }
            } else {
                failures = 0;
                refusals = 0;
            }
        }
    }

    /** Copies up to `limit` bytes, adding each one that reached the player to sent[0] */
    private static void copy(InputStream in, Http.Response res, long limit, long[] sent) throws IOException {
        byte[] buf = new byte[32768];
        while (sent[0] < limit) {
            int n = in.read(buf, 0, (int) Math.min(buf.length, limit - sent[0]));
            if (n < 0) break;
            res.write(buf, 0, n);
            sent[0] += n;
        }
    }
}
