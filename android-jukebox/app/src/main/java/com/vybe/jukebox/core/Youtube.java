package com.vybe.jukebox.core;

import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/**
 * Where the jukebox gets YouTube from. On Android this is NewPipe's extractor (NewPipeYoutube); the
 * tests use a stand-in with their own songs. Everything else in the jukebox only sees this.
 */
public interface Youtube {

    /** One search result: the parts of a video the matching rules look at (YoutubeSearch) */
    final class Video {
        public String id;
        public String title;
        public String author = "";
        public List<String> badges = new ArrayList<>();
        public long lengthSeconds;
        public long viewCount;
        /** Widest first */
        public List<String> thumbnails = new ArrayList<>();
        public boolean isLive;
        public boolean isUpcoming;

        public Video() {}

        public Video(String id, String title, String author, long lengthSeconds) {
            this.id = id;
            this.title = title;
            this.author = author;
            this.lengthSeconds = lengthSeconds;
        }
    }

    /** One audio file of a song, ready to fetch */
    final class Audio {
        public String url;
        public String mimeType = "audio/webm";
        /** 0 when unknown */
        public long contentLength;
        public int itag = -1;
        /** Which YouTube client it came from (some refuse files for a while: see setAside) */
        public String client = "";
        /** Headers YouTube wants when the file is fetched (its user agent) */
        public Map<String, String> headers = new LinkedHashMap<>();
    }

    /** One video from a channel ("Your music") */
    final class ChannelVideo {
        public String videoId;
        public String title;
        public long duration;
        public String published = "";
        public long views;
        public String thumbnail = "";
    }

    final class Channel {
        public String channelId = "";
        public String name = "";
        public String avatar = "";
        public List<ChannelVideo> videos = new ArrayList<>();
    }

    List<Video> search(String query, int limit) throws Exception;

    Audio audio(String videoId) throws Exception;

    /** A channel link, @handle or ID: its uploads (newest first) */
    Channel channel(String input) throws Exception;

    /** YouTube refused a file from this client: leave it out for a while */
    default void setAside(String client) {}
}
