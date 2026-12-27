package com.vybe.jukebox.core;

import java.nio.file.Files;
import java.nio.file.Paths;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;

/** Runs the Java port of the matching rules on the same cases, printing the same JSON as js-answers.cjs */
public class SearchCompare {
    public static void main(String[] a) throws Exception {
        List<Object> cases = Json.arr(Json.parse(new String(Files.readAllBytes(Paths.get(a[0])), "UTF-8")));
        List<Object> out = new ArrayList<>();
        for (Object o : cases) {
            Map<String, Object> c = Json.obj(o);
            List<Youtube.Video> results = new ArrayList<>();
            for (Object r : Json.arr(c.get("results"))) {
                Map<String, Object> m = Json.obj(r);
                Youtube.Video v = new Youtube.Video(Json.str(m, "id"), Json.str(m, "title"), Json.str(Json.obj(m.get("author")), "name"), (long) Json.num(m, "lengthSeconds"));
                for (Object b : Json.arr(Json.obj(m.get("author")).get("badges"))) v.badges.add((String) b);
                v.viewCount = (long) Json.num(m, "viewCount");
                List<Map<String, Object>> th = new ArrayList<>();
                for (Object t : Json.arr(m.get("thumbnails"))) th.add(Json.obj(t));
                th.sort((x, y) -> Double.compare(Json.num(y, "width"), Json.num(x, "width")));
                for (Map<String, Object> t : th) v.thumbnails.add(Json.str(t, "url"));
                v.isLive = Json.bool(m, "isLive");
                results.add(v);
            }
            List<String> avoid = new ArrayList<>();
            for (Object x : Json.arr(c.get("avoid"))) avoid.add((String) x);
            List<Object> ranked = new ArrayList<>();
            for (YoutubeSearch.Ranked r : YoutubeSearch.rankMatches(results, Json.str(c, "title"), Json.str(c, "artist"), (long) Json.num(c, "duration"), avoid)) {
                ranked.add(Json.of("score", Math.round(r.score * 1000) / 1000.0, "videoId", r.song.get("videoId"), "channel", r.channel));
            }
            Map<String, Object> best = YoutubeSearch.bestMatch(results, Json.str(c, "title"), Json.str(c, "artist"), (long) Json.num(c, "duration"), avoid);
            out.add(Json.of("songs", YoutubeSearch.songsFromResults(results, Json.str(c, "query"), true),
                    "plain", YoutubeSearch.songsFromResults(results, Json.str(c, "query"), false),
                    "ranked", ranked, "best", best == null ? null : best.get("videoId")));
        }
        new java.io.PrintStream(System.out, true, "UTF-8").print(Json.stringify(out));
    }
}
