package com.vybe.jukebox.core;

import java.text.Normalizer;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collection;
import java.util.HashMap;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * YouTube search for songs (a port of the PC jukebox's electron/youtubeSearch.cjs, rule for rule).
 *
 * Turns YouTube's video results into songs (artist + title), drops things that aren't songs (full
 * albums, hour-long mixes, reactions, lessons, live streams), and picks the best video for a known
 * song: the album audio ("Artist - Topic" channels) at the right length first, never a live, sped-up
 * or karaoke version unless that's what was asked for. Searches leave music videos out.
 */
public final class YoutubeSearch {
    private YoutubeSearch() {}

    static final List<String> NOT_A_SONG = Arrays.asList(
            "full album", "album completo", "playlist", "megamix", "nonstop", "non-stop", "non stop", "hour loop", "1 hour", "2 hours", "10 hours",
            "compilation", "reaction", "reacts", "tutorial", "lesson", "how to play", "karaoke", "8d audio", "slowed", "sped up", "speed up",
            "nightcore", "bass boosted", "mashup", "parody", "trailer", "interview", "behind the scenes", "making of", "teaser", "ringtone",
            "cover by", "covered by", "ai cover", "fan made", "tiktok", "challenge", "meme", "shorts", "live stream", "livestream", "podcast",
            "documentary", "explained", "review", "breakdown", "analysis", "guitar tutorial", "piano tutorial", "drum cover", "guitar cover",
            "piano cover", "lyric prank", "top 10", "top 20", "top 50", "top 100", "greatest hits");
    static final List<String> VERSION_WORDS = Arrays.asList("live", "cover", "remix", "acoustic", "instrumental", "reverb", "demo", "rehearsal", "unplugged");

    private static final int CI = Pattern.CASE_INSENSITIVE | Pattern.UNICODE_CASE;
    static final Pattern TAGS = Pattern.compile("\\s*[(\\[][^)\\]]*\\b(official|lyrics?|audio|video|visuali[sz]er|hd|hq|4k|mv|m/v|explicit|clean|out now|premiere)\\b[^)\\]]*[)\\]]", CI);
    static final Pattern TRAILING = Pattern.compile("\\s+(?:[-–|]\\s*)?(?:official\\s+)?(?:music\\s+video|lyrics?\\s+video|lyric\\s+visuali[sz]er|visuali[sz]er|official\\s+video|official\\s+audio|audio|lyrics)\\s*$", CI);
    static final Pattern MUSIC_VIDEO = Pattern.compile("\\b(?:official\\s+(?:music\\s+)?video|music\\s+video|official\\s+mv|m/v|video\\s+oficial|videoclipe?|official\\s+visuali[sz]er)\\b|[(\\[]\\s*(?:official\\s+)?(?:hd\\s+|4k\\s+)?video\\s*[)\\]]|[(\\[]\\s*mv\\s*[)\\]]", CI);
    static final Pattern AUDIO = Pattern.compile("\\b(?:official\\s+)?audio\\b", CI);
    private static final Pattern DASH_SPLIT = Pattern.compile("\\s+[-–—]\\s+");
    private static final Pattern BRACKETS = Pattern.compile("\\s*[(\\[][^)\\]]*[)\\]]");

    static String decode(String s) {
        return String.valueOf(s == null ? "" : s).replace("&amp;", "&").replace("&quot;", "\"").replace("&#39;", "'");
    }

    /** Lower case, no accents or apostrophes, words separated by single spaces */
    public static String norm(String s) {
        String t = Normalizer.normalize(String.valueOf(s == null ? "" : s).toLowerCase(), Normalizer.Form.NFKD);
        t = t.replaceAll("[\\u0300-\\u036f]", "").replaceAll("['’`]", "").replaceAll("[^a-z0-9]+", " ");
        return t.trim();
    }

    public static String cleanSongTitle(String raw) {
        String t = decode(raw).replaceAll("\\s+", " ").trim();
        for (int i = 0; i < 2; i++) {
            t = TAGS.matcher(t).replaceAll("").trim();
            String cut = TRAILING.matcher(t).replaceAll("").trim();
            if (!cut.isEmpty()) t = cut;
        }
        return t.replaceAll("\\s*[|•]\\s*$", "").trim();
    }

    /** Video → song: who sings it and what it's called (the same fields as the PC jukebox) */
    public static Map<String, Object> toSong(Youtube.Video v) {
        if (v == null || v.id == null || v.title == null || v.id.isEmpty() || v.title.isEmpty()) return null;
        String channel = decode(v.author).trim();
        boolean topic = channel.endsWith(" - Topic");
        boolean vevo = channel.toLowerCase().endsWith("vevo");
        boolean officialArtist = false;
        for (String b : v.badges) if (b != null && b.toLowerCase().contains("official artist")) officialArtist = true;
        String artist = channel.replaceAll(" - Topic$", "").replaceAll("(?i)VEVO$", "").trim();
        String title = cleanSongTitle(v.title);
        if (!topic) {
            String[] parts = DASH_SPLIT.split(title, -1); // -1: keep empty pieces, as JavaScript's split does
            if (parts.length >= 2) {
                // "Artist - Song" is the usual way videos are named
                artist = parts[0].trim();
                title = String.join(" - ", Arrays.copyOfRange(parts, 1, parts.length)).trim();
            } else if (vevo) {
                artist = artist.replaceAll("([a-z])([A-Z])", "$1 $2"); // "TaylorSwiftVEVO" → "Taylor Swift"
            }
        }
        boolean named = topic || vevo || officialArtist || Pattern.compile(" [-–—] ").matcher(cleanSongTitle(v.title)).find();
        Map<String, Object> s = new LinkedHashMap<>();
        s.put("named", named);
        s.put("videoId", v.id);
        s.put("title", title.isEmpty() ? cleanSongTitle(v.title) : title);
        s.put("artist", !artist.isEmpty() ? artist : !channel.isEmpty() ? channel : "Unknown artist");
        s.put("duration", v.lengthSeconds);
        s.put("views", v.viewCount);
        s.put("thumbnail", v.thumbnails.isEmpty() ? "https://i.ytimg.com/vi/" + v.id + "/hqdefault.jpg" : v.thumbnails.get(0));
        s.put("topic", topic);
        s.put("official", topic || vevo || officialArtist || Pattern.compile("\\bofficial\\b", CI).matcher(v.title).find());
        s.put("rawTitle", decode(v.title));
        return s;
    }

    /** A music video rather than an audio-only upload. VEVO channels only post music videos. */
    public static boolean isMusicVideo(Youtube.Video v) {
        String t = decode(v == null ? "" : v.title);
        if (AUDIO.matcher(t).find()) return false;
        if (MUSIC_VIDEO.matcher(t).find()) return true;
        return decode(v == null ? "" : v.author).trim().toLowerCase().endsWith("vevo");
    }

    /** How good a copy of a song this upload is: album audio, then official audio, then the rest */
    static int audioRank(Map<String, Object> s) {
        if (Boolean.TRUE.equals(s.get("topic"))) return 3;
        if (AUDIO.matcher(String.valueOf(s.get("rawTitle"))).find()) return 2;
        return Boolean.TRUE.equals(s.get("official")) ? 1 : 0;
    }

    /** The parts of a video title that describe the version: (brackets), [tags], "| …", and anything after a second " - " */
    static String versionText(String title) {
        String t = decode(title);
        List<String> bits = new ArrayList<>();
        Matcher m = Pattern.compile("[(\\[]([^)\\]]*)[)\\]]").matcher(t);
        while (m.find()) bits.add(m.group(1));
        String[] bar = t.split("\\s[|•]\\s", -1);
        for (int i = 1; i < bar.length; i++) bits.add(bar[i]);
        String[] dashes = DASH_SPLIT.split(t, -1);
        for (int i = 2; i < dashes.length; i++) bits.add(dashes[i]);
        if (Pattern.compile("\\blive\\s+(at|from|in|on|session|performance)\\b", CI).matcher(t).find()) bits.add("live");
        return " " + norm(String.join(" ", bits)) + " ";
    }

    /** Words in the result that the search didn't ask for */
    static boolean unwanted(String text, String query) {
        String t = " " + norm(text) + " ";
        String q = " " + norm(query) + " ";
        for (String w : NOT_A_SONG) {
            String nw = " " + norm(w) + " ";
            if (t.contains(nw) && !q.contains(nw)) return true;
        }
        String v = versionText(text);
        for (String w : VERSION_WORDS) if (v.contains(" " + w + " ") && !q.contains(" " + w + " ")) return true;
        return false;
    }

    /**
     * Songs from a list of search results, in YouTube's order. With audioOnly, music videos are left
     * out and each song is listed once, as its best audio upload.
     */
    public static List<Map<String, Object>> songsFromResults(List<Youtube.Video> results, String query, boolean audioOnly) {
        List<Map<String, Object>> out = new ArrayList<>();
        Set<String> seen = new HashSet<>();
        Map<String, Integer> bySong = new HashMap<>();
        for (Youtube.Video v : results) {
            if (v == null || v.isLive || v.isUpcoming) continue;
            long len = v.lengthSeconds;
            if (len != 0 && (len < 60 || len > 15 * 60)) continue; // not a song: Shorts, jingles, hour-long mixes
            if (unwanted(v.title, query)) continue;
            if (audioOnly && isMusicVideo(v)) continue;
            Map<String, Object> s = toSong(v);
            if (s == null || seen.contains((String) s.get("videoId"))) continue;
            // Someone's upload that isn't called "Artist - Song": the channel would show as the artist
            if (audioOnly && !Boolean.TRUE.equals(s.get("named")) && !Boolean.TRUE.equals(s.get("official"))) continue;
            seen.add((String) s.get("videoId"));
            if (audioOnly) {
                String key = norm(BRACKETS.matcher((String) s.get("title")).replaceAll("")) + "|" + norm((String) s.get("artist"));
                Integer at = bySong.get(key);
                if (at != null) {
                    if (audioRank(s) > audioRank(out.get(at))) out.set(at, s);
                    continue;
                }
                bySong.put(key, out.size());
            }
            out.add(s);
        }
        return out;
    }

    public static final class Ranked {
        public final double score;
        public final Map<String, Object> song;
        public final String channel;
        Ranked(double score, Map<String, Object> song, String channel) { this.score = score; this.song = song; this.channel = channel; }
    }

    /** Every plausible video for a known song, best first, with its score (title, artist and, when known, length) */
    public static List<Ranked> rankMatches(List<Youtube.Video> results, String title, String artist, long duration, Collection<String> avoid) {
        String wantTitle = norm(BRACKETS.matcher(String.valueOf(title == null ? "" : title)).replaceAll(""));
        String wantArtist = norm(String.valueOf(artist == null ? "" : artist).split("(?i)\\s*(?:&|,|\\bx\\b|\\bfeat\\.?|\\bft\\.?|\\bwith\\b)\\s*")[0]);
        String asked = title + " " + artist;
        Set<String> skip = new HashSet<>(avoid == null ? new ArrayList<>() : avoid);
        List<Ranked> ranked = new ArrayList<>();
        Set<String> seen = new HashSet<>();
        for (Youtube.Video v : results) {
            if (v == null || v.isLive || v.isUpcoming || skip.contains(v.id) || seen.contains(v.id)) continue;
            Map<String, Object> s = toSong(v);
            if (s == null) continue;
            if (unwanted(v.title, asked)) continue;
            long len = (Long) s.get("duration");
            if (len != 0 && (len < 45 || len > 20 * 60)) continue;
            String hayTitle = " " + norm((String) s.get("rawTitle")) + " ";
            String hayAll = hayTitle + norm(v.author) + " ";
            List<String> titleWords = new ArrayList<>();
            for (String w : wantTitle.split(" ")) if (w.length() > 1) titleWords.add(w);
            // Whole words only: "Love" isn't in "Lovely", "Hello" isn't in "Hello Kitty Theme" by someone else
            int hits = 0;
            for (String w : titleWords) if (hayTitle.contains(" " + w + " ")) hits++;
            double titleHit = titleWords.isEmpty() ? 0 : (double) hits / titleWords.size();
            if (titleHit < 0.6) continue; // a different song
            double score = titleHit * 40;
            boolean artistHit = !wantArtist.isEmpty() && (hayAll.contains(" " + wantArtist + " ") || hayAll.replace(" ", "").contains(wantArtist.replace(" ", "")));
            // The same title by someone else is a different song, unless it's the same length to the second
            boolean sameRecording = titleHit == 1 && duration != 0 && len != 0 && Math.abs(len - duration) <= 2;
            if (artistHit) score += 25;
            else if (!wantArtist.isEmpty()) score -= sameRecording ? 15 : 45;
            if (Boolean.TRUE.equals(s.get("topic"))) score += 20; // album audio: the cleanest, lyrics-friendly version
            else if (AUDIO.matcher((String) s.get("rawTitle")).find()) score += 14; // "Official Audio"
            else if (Boolean.TRUE.equals(s.get("official"))) score += 10;
            if (duration != 0 && len != 0) {
                long gap = Math.abs(len - duration);
                score += gap <= 3 ? 20 : gap <= 8 ? 10 : gap <= 20 ? 0 : -25; // music videos with long intros lose out
            }
            if (isMusicVideo(v)) score -= 14; // only when there's no audio upload of the song
            seen.add(v.id);
            ranked.add(new Ranked(score, s, decode(v.author)));
        }
        ranked.sort((a, b) -> Double.compare(b.score, a.score));
        return ranked;
    }

    /** The best video for a known song (title, artist and, when known, its length), or null */
    public static Map<String, Object> bestMatch(List<Youtube.Video> results, String title, String artist, long duration, Collection<String> avoid) {
        List<Ranked> r = rankMatches(results, title, artist, duration, avoid);
        return !r.isEmpty() && r.get(0).score >= 35 ? r.get(0).song : null;
    }
}
