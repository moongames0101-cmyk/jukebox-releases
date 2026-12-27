package com.vybe.jukebox.core;

import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * The jukebox's small web lookups (ports of the PC jukebox's lyricsFetcher.cjs, robotResearch.cjs and
 * the AI double-check in main.cjs): sing-along lyrics from LRCLIB, the robot's song facts from
 * Wikipedia, and asking Claude which video is the real recording (with the owner's own API key).
 */
public final class Lookups {
    private Lookups() {}

    private static final int CI = Pattern.CASE_INSENSITIVE;

    // ── Lyrics (LRCLIB): only lyrics recorded at the playing song's length, so the words stay in time

    static final String LRCLIB = "https://lrclib.net/api/";
    static final String CLIENT = "Pub Touchscreen Jukebox (https://github.com/moongames0101-cmyk/jukebox-releases)";
    static final int MAX_LENGTH_GAP = 4;

    /** "Song (feat. X) [Official Video] - Remastered 2011" → "Song" */
    static String lyricsTitle(String title) {
        return String.valueOf(title == null ? "" : title)
                .replaceAll("(?i)\\s*[(\\[][^)\\]]*\\b(feat|ft|with|official|video|audio|lyrics?|remaster(ed)?|radio edit|explicit|clean|mono|stereo|visuali[sz]er)\\b[^)\\]]*[)\\]]", "")
                .replaceAll("(?i)\\s+-\\s+(\\d{4}\\s+)?remaster(ed)?(\\s+\\d{4})?.*$", "")
                .replaceAll("(?i)\\s+-\\s+(radio edit|single version|edit)$", "")
                .replaceAll("\\s+", " ")
                .trim();
    }

    /** "Lady Gaga & Bruno Mars" → "Lady Gaga" */
    static String lyricsArtist(String artist) {
        return String.valueOf(artist == null ? "" : artist).split("(?i)\\s*(?:&|\\bx\\b|\\bfeat\\.?|\\bft\\.?|\\bwith\\b)\\s*")[0].trim();
    }

    private static List<Object> lrclibSearch(Map<String, String> params) throws Exception {
        StringBuilder qs = new StringBuilder();
        for (Map.Entry<String, String> e : params.entrySet()) {
            if (qs.length() > 0) qs.append('&');
            qs.append(Http.encode(e.getKey())).append('=').append(Http.encode(e.getValue()));
        }
        try (Http.Fetched res = Http.get(LRCLIB + "search?" + qs, Http.headers("User-Agent", CLIENT, "Lrclib-Client", CLIENT), 15000)) {
            if (res.status == 404) return new ArrayList<>();
            if (!res.ok()) throw new Exception("Lyrics service answered " + res.status);
            List<Object> a = Json.arr(res.json());
            return a == null ? new ArrayList<>() : a;
        }
    }

    static Map<String, Object> pickLyrics(List<Object> results, double duration) {
        List<Map<String, Object>> synced = new ArrayList<>();
        for (Object o : results) {
            Map<String, Object> r = Json.obj(o);
            if (r != null && r.get("syncedLyrics") instanceof String && !((String) r.get("syncedLyrics")).trim().isEmpty() && !Json.bool(r, "instrumental")) synced.add(r);
        }
        if (synced.isEmpty()) return null;
        if (duration == 0) return synced.get(0);
        Map<String, Object> best = null;
        double bestGap = Double.MAX_VALUE;
        for (Map<String, Object> r : synced) {
            double gap = Math.abs(Json.num(r, "duration") - duration);
            if (gap <= MAX_LENGTH_GAP && gap < bestGap) { best = r; bestGap = gap; }
        }
        return best;
    }

    public static Map<String, Object> lyrics(String title, String artist, double duration) {
        String t = lyricsTitle(title);
        String a = lyricsArtist(artist);
        if (t.isEmpty() || a.isEmpty()) return Json.of("ok", false, "reason", "none");
        double length = duration > 20 ? duration : 0;
        try {
            String full = String.valueOf(artist).trim();
            List<Map<String, String>> attempts = new ArrayList<>();
            Map<String, String> one = new LinkedHashMap<>();
            one.put("track_name", t);
            one.put("artist_name", full);
            attempts.add(one);
            if (!a.equals(full)) {
                Map<String, String> two = new LinkedHashMap<>();
                two.put("track_name", t);
                two.put("artist_name", a);
                attempts.add(two);
            }
            Map<String, String> three = new LinkedHashMap<>();
            three.put("q", a + " " + t);
            attempts.add(three);
            for (Map<String, String> params : attempts) {
                Map<String, Object> found = pickLyrics(lrclibSearch(params), length);
                if (found != null) {
                    return Json.of("ok", true, "synced", found.get("syncedLyrics"), "duration", Json.num(found, "duration"),
                            "trackName", Json.str(found, "trackName").isEmpty() ? t : Json.str(found, "trackName"),
                            "artistName", Json.str(found, "artistName").isEmpty() ? a : Json.str(found, "artistName"));
                }
            }
            return Json.of("ok", false, "reason", "none");
        } catch (Exception e) {
            return Json.of("ok", false, "reason", "error", "message", String.valueOf(e.getMessage()));
        }
    }

    // ── The VYBE robot's research: a few short, pub-friendly facts about a song from Wikipedia

    static final String WIKI_SEARCH = "https://en.wikipedia.org/w/api.php";
    static final String WIKI_SUMMARY = "https://en.wikipedia.org/api/rest_v1/page/summary/";
    static final String ROBOT_CLIENT = "VYBE Jukebox robot/1.0 (https://github.com/moongames0101-cmyk/jukebox-releases)";
    static final int MAX_LEN = 110;
    static final Pattern SENSITIVE = Pattern.compile("\\b(die[ds]?|death|dead|dying|kill(ed|ing|s)?|murder\\w*|suicid\\w*|overdos\\w*|drugs?|heroin|cocaine|arrest\\w*|prison|jail\\w*|convict\\w*|sex\\w*|rape\\w*|abus\\w*|assault\\w*|racis\\w*|nazi\\w*|terror\\w*|shoot\\w*|gun\\w*|war\\b|violen\\w*|lawsuit\\w*|sued|controvers\\w*|banned|explicit)\\b", CI);
    static final Pattern ABBREVIATIONS = Pattern.compile("(?:^|\\s)(Mr|Mrs|Ms|Dr|St|Jr|Sr|No|vs|feat|ft|Vol|Op|Jan|Feb|Mar|Apr|Aug|Sept?|Oct|Nov|Dec|[A-Z])\\.$");

    static String robotNorm(String s) {
        return String.valueOf(s == null ? "" : s).toLowerCase().replaceAll("^the\\s+", "").replaceAll("[^a-z0-9]+", " ").trim();
    }

    static String robotArtist(String artist) {
        return String.valueOf(artist == null ? "" : artist).split("(?i)\\s*(?:&|,|\\bx\\b|\\bfeat\\.?|\\bft\\.?|\\bwith\\b|\\band\\b)\\s*")[0].trim();
    }

    static String robotTitle(String title) {
        return String.valueOf(title == null ? "" : title).replaceAll("\\s*[(\\[][^)\\]]*[)\\]]", "").replaceAll("\\s+-\\s+.*$", "").trim();
    }

    /** Sentences, without splitting after "Mr." or initials like "U.S." */
    static List<String> sentences(String text) {
        List<String> out = new ArrayList<>();
        int start = 0;
        Matcher m = Pattern.compile("[.!?](?=\\s+[\"“'A-Z0-9])").matcher(text);
        while (m.find()) {
            String upTo = text.substring(start, m.start() + 1);
            if (ABBREVIATIONS.matcher(upTo).find()) continue;
            out.add(upTo.trim());
            start = m.start() + 1;
        }
        String rest = text.substring(start).trim();
        if (!rest.isEmpty()) out.add(rest);
        return out;
    }

    static String shorten(String s) {
        if (s.length() <= MAX_LEN) return s;
        String cut = s.substring(0, MAX_LEN);
        int comma = cut.lastIndexOf(',');
        if (comma < 40) return null;
        return cut.substring(0, comma).trim() + ".";
    }

    static List<String> cleanFacts(String extract, String artist) {
        String text = String.valueOf(extract == null ? "" : extract).replaceAll("\\s*\\([^)]*\\)", "").replaceAll("\\s*\\[[^\\]]*\\]", "").replaceAll("\\s+", " ").trim();
        String who = robotNorm(robotArtist(artist));
        List<String> facts = new ArrayList<>();
        if (who.isEmpty() || !robotNorm(text).contains(who)) return facts;
        List<String> all = sentences(text);
        for (String s : all.subList(0, Math.min(3, all.size()))) {
            if (SENSITIVE.matcher(s).find()) continue;
            String shortOne = shorten(s);
            if (shortOne != null && shortOne.length() >= 20) facts.add(shortOne);
            if (facts.size() == 2) break;
        }
        return facts;
    }

    private static Map<String, Object> wikiJson(String url) throws Exception {
        try (Http.Fetched res = Http.get(url, Http.headers("User-Agent", ROBOT_CLIENT, "Api-User-Agent", ROBOT_CLIENT, "Accept", "application/json"), 15000)) {
            if (!res.ok()) return null;
            return Json.obj(res.json());
        }
    }

    public static Map<String, Object> robotResearch(String title, String artist) {
        String song = robotTitle(title);
        String who = robotArtist(artist);
        if (song.isEmpty() || who.isEmpty()) return Json.of("ok", false, "reason", "none");
        try {
            String q = "action=query&list=search&srsearch=" + Http.encode(song + " " + who + " song") + "&srlimit=5&format=json";
            Map<String, Object> found = wikiJson(WIKI_SEARCH + "?" + q);
            List<String> titles = new ArrayList<>();
            Map<String, Object> query = found == null ? null : Json.obj(found.get("query"));
            List<Object> hits = query == null ? null : Json.arr(query.get("search"));
            if (hits != null) for (Object h : hits) {
                String t = Json.str(Json.obj(h), "title");
                if (!t.isEmpty() && titles.size() < 4) titles.add(t);
            }
            for (String page : titles) {
                Map<String, Object> sum = wikiJson(WIKI_SUMMARY + Http.encode(page));
                if (sum == null || "disambiguation".equals(sum.get("type")) || Json.str(sum, "extract").isEmpty()) continue;
                String about = Json.str(sum, "description") + " " + Json.str(sum, "extract");
                if (!Pattern.compile("\\b(song|single|track|ballad|anthem)\\b", CI).matcher(about).find()) continue;
                if (!robotNorm(Json.str(sum, "extract")).contains(robotNorm(song))) continue;
                List<String> facts = cleanFacts(Json.str(sum, "extract"), who);
                if (!facts.isEmpty()) {
                    List<String> out = new ArrayList<>();
                    // "It was released in 2003." reads better as "Mr. Brightside was released in 2003."
                    for (String f : facts) out.add(f.replaceFirst("^(It|The song|The single|The track)\\b", Matcher.quoteReplacement(song)));
                    return Json.of("ok", true, "facts", out);
                }
            }
            return Json.of("ok", false, "reason", "none");
        } catch (Exception e) {
            return Json.of("ok", false, "reason", "offline");
        }
    }

    // ── The official 30-second preview of a song, from Apple's music catalogue (only Apple's addresses)

    public static Map<String, Object> checkAudio(String url) {
        try {
            URL u = new URL(String.valueOf(url));
            if (!"https".equals(u.getProtocol()) || !u.getHost().toLowerCase().matches("^(.*\\.)?(itunes\\.apple\\.com|mzstatic\\.com|apple\\.com)$")) {
                return Json.of("ok", false, "message", "not an Apple preview");
            }
            try (Http.Fetched res = Http.get(u.toString(), null, 20000)) {
                if (!res.ok()) return Json.of("ok", false, "message", "HTTP " + res.status);
                return Json.of("ok", true, "bytes", res.bytes(6 * 1024 * 1024));
            }
        } catch (Exception e) {
            return Json.of("ok", false, "message", String.valueOf(e.getMessage()));
        }
    }

    // ── AI double-check: which video is the real recording? (Claude, with the owner's own Anthropic API key)

    public static String aiUrl = "https://api.anthropic.com/v1/messages";
    static final String AI_MODEL = "claude-haiku-5-5";
    static final String AI_SYSTEM = "You help a pub jukebox play the right recording of each song. Given a song and some YouTube videos, pick the video that plays the original studio recording by that artist: the album audio (\"Topic\" channel), the official music video or an official audio upload. A lyric video of the same recording is acceptable. Never pick a live performance, a cover by someone else, a remix, a sped-up, slowed, nightcore or 8D version, karaoke, an instrumental, a reaction, a tutorial or a full album. If none of them is the original recording, choose null. Reply with JSON only: {\"choice\": <number or null>, \"confidence\": \"high\" | \"medium\" | \"low\", \"reason\": \"<under 15 words>\"}";

    static final class AiError extends Exception {
        final int status;
        AiError(String m, int status) { super(m); this.status = status; }
    }

    static String askClaude(String apiKey, String system, String user, int maxTokens) throws Exception {
        Map<String, Object> body = Json.of("model", AI_MODEL, "max_tokens", maxTokens, "system", system,
                "messages", java.util.Collections.singletonList(Json.of("role", "user", "content", user)));
        try (Http.Fetched res = Http.fetch(aiUrl, "POST", Http.headers("content-type", "application/json", "x-api-key", String.valueOf(apiKey).trim(), "anthropic-version", "2023-06-01"),
                Json.stringify(body).getBytes(StandardCharsets.UTF_8), 30000)) {
            Map<String, Object> data = null;
            try { data = Json.obj(res.json()); } catch (Exception ignored) { }
            if (!res.ok()) {
                Map<String, Object> err = data == null ? null : Json.obj(data.get("error"));
                throw new AiError(err != null && !Json.str(err, "message").isEmpty() ? Json.str(err, "message") : "HTTP " + res.status, res.status);
            }
            StringBuilder text = new StringBuilder();
            List<Object> content = data == null ? null : Json.arr(data.get("content"));
            if (content != null) for (Object c : content) {
                Map<String, Object> part = Json.obj(c);
                if (part != null && "text".equals(part.get("type"))) text.append(Json.str(part, "text"));
            }
            return text.toString();
        }
    }

    public static Map<String, Object> aiPickVideo(Map<String, Object> params) {
        try {
            String apiKey = Json.str(params, "apiKey");
            if (apiKey.isEmpty()) return Json.of("ok", false, "message", "no key");
            List<Object> all = Json.arr(params.get("candidates"));
            List<Map<String, Object>> list = new ArrayList<>();
            if (all != null) for (Object o : all) if (Json.obj(o) != null && list.size() < 8) list.add(Json.obj(o));
            if (list.isEmpty()) return Json.of("ok", true, "choice", null, "confidence", "high", "reason", "No videos to choose from");
            Map<String, Object> song = Json.obj(params.get("song"));
            Map<String, Object> s = new LinkedHashMap<>();
            s.put("title", Json.str(song, "title"));
            s.put("artist", Json.str(song, "artist"));
            if (!Json.str(song, "album").isEmpty()) s.put("album", Json.str(song, "album"));
            if (song != null && song.get("year") != null) s.put("year", song.get("year"));
            if (Json.num(song, "duration") > 0) s.put("lengthSeconds", song.get("duration"));
            List<Object> videos = new ArrayList<>();
            for (int i = 0; i < list.size(); i++) {
                Map<String, Object> c = list.get(i);
                Map<String, Object> v = Json.of("number", i + 1, "title", Json.str(c, "title"), "channel", Json.str(c, "channel"));
                if (Json.num(c, "duration") > 0) v.put("lengthSeconds", c.get("duration"));
                if (Json.num(c, "views") > 0) v.put("views", c.get("views"));
                videos.add(v);
            }
            String text = askClaude(apiKey, AI_SYSTEM, Json.stringify(Json.of("song", s, "videos", videos)), 150);
            Matcher m = Pattern.compile("\\{[\\s\\S]*\\}").matcher(text);
            Map<String, Object> json = Json.obj(Json.parse(m.find() ? m.group() : "{}"));
            Object choice = json == null ? null : json.get("choice");
            int n = choice instanceof Number ? ((Number) choice).intValue() : 0;
            Object pick = n >= 1 && n <= list.size() ? list.get(n - 1).get("videoId") : null;
            String confidence = Json.str(json, "confidence");
            if (!confidence.equals("high") && !confidence.equals("medium") && !confidence.equals("low")) confidence = "low";
            String reason = Json.str(json, "reason");
            return Json.of("ok", true, "choice", pick, "confidence", confidence, "reason", reason.length() > 140 ? reason.substring(0, 140) : reason);
        } catch (AiError e) {
            return Json.of("ok", false, "message", e.getMessage(), "status", e.status);
        } catch (Exception e) {
            return Json.of("ok", false, "message", String.valueOf(e.getMessage()), "status", 0);
        }
    }

    public static Map<String, Object> aiTestKey(Map<String, Object> params) {
        String apiKey = Json.str(params, "apiKey").trim();
        if (apiKey.isEmpty()) return Json.of("ok", false, "message", "Paste your API key first.");
        try {
            askClaude(apiKey, "Reply with the single word: ready", "Ready?", 5);
            return Json.of("ok", true);
        } catch (AiError e) {
            String msg = e.status == 401 ? "That key wasn’t accepted. Check it was copied in full."
                    : e.status == 402 || Pattern.compile("credit|billing", CI).matcher(String.valueOf(e.getMessage())).find() ? "The key works, but the account has no credit. Add some at console.anthropic.com."
                    : "Couldn’t reach Claude: " + e.getMessage();
            return Json.of("ok", false, "status", e.status, "message", msg);
        } catch (Exception e) {
            return Json.of("ok", false, "status", 0, "message", "Couldn’t reach Claude: " + e.getMessage());
        }
    }
}
