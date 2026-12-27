package com.vybe.jukebox.core;

import java.io.IOException;

/** The app's own files (the jukebox screen and the phone pages): Android's assets, or a folder in the tests */
public interface Assets {
    byte[] read(String path) throws IOException;
}
