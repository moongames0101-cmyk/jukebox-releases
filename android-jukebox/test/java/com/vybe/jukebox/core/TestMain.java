package com.vybe.jukebox.core;

import java.io.File;
import java.io.IOException;
import java.io.RandomAccessFile;
import java.nio.file.Files;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * The jukebox's Java side on a normal computer, for the tests: a stand-in YouTube with test songs
 * (served in pieces, like googlevideo), and a stand-in for the Android app around it. Prints one
 * line of JSON with where everything is, then runs until it's stopped.
 *
 * Usage: TestMain <assets folder> <data folder> <audio folder>
 */
public class TestMain {
    static final String[][] SONGS = {
            // id, title, channel, seconds, file
            {"tstBright01", "The Killers - Mr. Brightside (Official Audio)", "The Killers", "222", "song1.wav"},
            {"tstWonder02", "Wonderwall (Remastered)", "Oasis - Topic", "258", "song2.wav"},
            {"tstSweetC03", "Neil Diamond - Sweet Caroline (Audio)", "Neil Diamond", "203", "song3.wav"},
            {"tstDancin04", "Dancing Queen", "ABBA - Topic", "231", "song4.wav"},
            {"tstLights05", "The Weeknd - Blinding Lights (Official Audio)", "The Weeknd", "200", "song5.wav"},
            {"tstRhapso06", "Queen – Bohemian Rhapsody (Official Video Remastered)", "Queen Official", "355", "song6.wav"},
    };

    public static void main(String[] args) throws Exception {
        File assetsDir = new File(args[0]);
        File dataDir = new File(args[1]);
        File audioDir = new File(args[2]);
        AtomicInteger audioRequests = new AtomicInteger();
        AtomicInteger refusals = new AtomicInteger(Integer.getInteger("refuseFirst", 0));

        // googlevideo's stand-in: the files in pieces, honouring Range (and refusing a few if asked, like YouTube)
        Http.Server video = new Http.Server("127.0.0.1", 0, 1024, (req, res) -> {
            Matcher m = Pattern.compile("^/a/([\\w-]{11})$").matcher(req.path);
            String[] song = m.matches() ? find(m.group(1)) : null;
            if (song == null) { res.send(404, null, new byte[0], null); return; }
            if (refusals.getAndDecrement() > 0) { res.send(403, null, new byte[0], null); return; }
            audioRequests.incrementAndGet();
            File f = new File(audioDir, song[4]);
            long total = f.length();
            Matcher r = Pattern.compile("^bytes=(\\d+)-(\\d*)$").matcher(req.header("range"));
            long start = 0, end = total - 1;
            if (r.matches()) {
                start = Long.parseLong(r.group(1));
                if (!r.group(2).isEmpty()) end = Math.min(end, Long.parseLong(r.group(2)));
            }
            byte[] body = new byte[(int) (end - start + 1)];
            try (RandomAccessFile raf = new RandomAccessFile(f, "r")) {
                raf.seek(start);
                raf.readFully(body);
            }
            res.send(r.matches() ? 206 : 200, "audio/wav", body, r.matches() ? Http.headers("Content-Range", "bytes " + start + "-" + end + "/" + total) : null);
        });
        String videoBase = "http://127.0.0.1:" + video.port();

        Youtube fake = new Youtube() {
            @Override
            public List<Video> search(String query, int limit) {
                List<Video> out = new ArrayList<>();
                List<String> words = new ArrayList<>(Arrays.asList(YoutubeSearch.norm(query).split(" ")));
                words.removeAll(Arrays.asList("audio", "official", ""));
                for (String[] s : SONGS) {
                    String hay = " " + YoutubeSearch.norm(s[1] + " " + s[2]) + " ";
                    boolean all = !words.isEmpty();
                    for (String w : words) if (!hay.contains(" " + w + " ")) all = false;
                    if (all) {
                        Video v = new Video(s[0], s[1], s[2], Long.parseLong(s[3]));
                        v.viewCount = 1000000;
                        out.add(v);
                    }
                }
                return out.subList(0, Math.min(limit, out.size()));
            }

            @Override
            public Audio audio(String videoId) throws Exception {
                String[] s = find(videoId);
                if (s == null) throw new Exception("This video is unavailable");
                Audio a = new Audio();
                a.url = videoBase + "/a/" + videoId;
                a.contentLength = new File(audioDir, s[4]).length();
                a.mimeType = "audio/wav";
                a.itag = 251;
                a.client = "test";
                a.headers.put("User-Agent", "VYBE test");
                return a;
            }

            @Override
            public Channel channel(String input) {
                Channel c = new Channel();
                c.channelId = "UCtestchannel000000000000";
                c.name = "Test Channel";
                for (String[] s : SONGS) {
                    ChannelVideo v = new ChannelVideo();
                    v.videoId = s[0];
                    v.title = s[1];
                    v.duration = Long.parseLong(s[3]);
                    c.videos.add(v);
                }
                return c;
            }
        };

        AtomicInteger reloads = new AtomicInteger();
        boolean[] full = {true};
        Jukebox.Platform platform = new Jukebox.Platform() {
            public File dataDir() { return dataDir; }
            public String version() { return "3.3.2"; }
            public String deviceName() { return "Test tablet"; }
            public Map<String, Object> systemInfo() { return Jukebox.systemInfo("Test tablet", 8, 8L << 30, true); }
            public boolean isFullscreen() { return full[0]; }
            public boolean setFullscreen(boolean on) { full[0] = on; return on; }
            public void minimize() { }
            public void close() { }
            public void relaunch() { }
            public void reloadScreen() { reloads.incrementAndGet(); }
            public Map<String, Object> appUpdateState() { return Json.of("phase", "off", "version", null, "percent", 0, "error", null); }
            public Map<String, Object> checkForUpdate() { return Json.of("success", false, "error", "Updates come from the app"); }
            public Map<String, Object> installUpdate() { return Json.of("success", false, "error", "Updates come from the app"); }
        };

        Assets assets = path -> {
            File f = new File(assetsDir, path);
            if (!f.getCanonicalPath().startsWith(assetsDir.getCanonicalPath()) || !f.isFile()) throw new IOException("no such file");
            return Files.readAllBytes(f.toPath());
        };

        Jukebox jukebox = new Jukebox(platform, fake, assets);
        jukebox.reportToOwner(false); // never post to the real owner's list from a test
        jukebox.start();
        // Wait for the phone server to be up
        for (int i = 0; i < 50 && !Json.bool(jukebox.remoteInfo(), "running"); i++) Thread.sleep(100);

        // A tiny control line for the tests: counters, and a health event to pass on
        Http.Server control = new Http.Server("127.0.0.1", 0, 1024, (req, res) -> {
            if (req.path.equals("/counts")) {
                res.json(200, Json.of("audioRequests", audioRequests.get(), "reloads", reloads.get(), "lastHeartbeat", jukebox.lastHeartbeat()), null);
            } else if (req.path.equals("/health")) {
                jukebox.noteHealth("test", "A test event", "Nothing to fix");
                res.json(200, Json.of("ok", true), null);
            } else if (req.path.equals("/emit")) {
                jukebox.emit(req.param("channel"), Json.parse(req.param("data")));
                res.json(200, Json.of("ok", true), null);
            } else {
                res.send(404, null, new byte[0], null);
            }
        });

        Map<String, Object> ep = Json.obj(Json.parse(jukebox.endpointJson()));
        ep.put("phone", jukebox.remoteInfo().get("localUrl"));
        ep.put("phonePort", 8787);
        ep.put("control", "http://127.0.0.1:" + control.port());
        ep.put("video", videoBase);
        System.out.println(Json.stringify(ep));
        System.out.flush();
        Thread.currentThread().join();
    }

    static String[] find(String id) {
        for (String[] s : SONGS) if (s[0].equals(id)) return s;
        return null;
    }

    static { Locale.setDefault(Locale.UK); }
}
