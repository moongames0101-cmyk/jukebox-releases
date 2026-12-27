package com.vybe.jukebox.core;

import java.nio.charset.StandardCharsets;
import java.security.KeyFactory;
import java.security.MessageDigest;
import java.security.PublicKey;
import java.security.SecureRandom;
import java.security.interfaces.RSAPublicKey;
import java.security.spec.X509EncodedKeySpec;
import java.util.Arrays;
import java.util.Base64;
import java.util.Map;
import java.util.function.BooleanSupplier;
import java.util.function.Supplier;

import javax.crypto.Cipher;
import javax.crypto.spec.GCMParameterSpec;
import javax.crypto.spec.SecretKeySpec;

/**
 * The VYBE owner can see every jukebox that's switched on (a port of the PC jukebox's electron/fleet.cjs).
 *
 * Each jukebox posts a short note to ntfy.sh: its name, version, Wi-Fi address and internet link,
 * sealed with the owner's public key (fleet/owner-key.pem in the releases repo), so only the owner's
 * VYBE Control app can read it. Note format: "v1.key.iv.tag.data" in base64 (RSA-OAEP SHA-1 sealing
 * an AES-256-GCM key). Until a key is published, nothing is sent. Admin can switch it off.
 */
public final class Fleet {
    public static final String NTFY = "https://ntfy.sh";
    public static final String KEY_URL = "https://raw.githubusercontent.com/moongames0101-cmyk/jukebox-releases/main/fleet/owner-key.pem";
    static final long CHECK_IN_MS = 60L * 60 * 1000;
    static final long KEY_FRESH_MS = 24L * 60 * 60 * 1000;
    static final long KEY_RETRY_MS = 60L * 60 * 1000;

    /** An RSA public key from PEM text, or null */
    public static PublicKey readKey(String pem) {
        if (pem == null || !pem.contains("-----BEGIN PUBLIC KEY-----")) return null;
        try {
            String b64 = pem.replaceAll("-----[A-Z ]+-----", "").replaceAll("\\s", "");
            PublicKey k = KeyFactory.getInstance("RSA").generatePublic(new X509EncodedKeySpec(Base64.getDecoder().decode(b64)));
            return k instanceof RSAPublicKey ? k : null;
        } catch (Exception e) {
            return null;
        }
    }

    /** The ntfy topic for an owner key: the same on every jukebox, and impossible to guess without the key */
    public static String topicFor(PublicKey key) throws Exception {
        byte[] hash = MessageDigest.getInstance("SHA-256").digest(key.getEncoded());
        StringBuilder b = new StringBuilder("vybe-");
        for (int i = 0; i < 16; i++) b.append(String.format("%02x", hash[i] & 0xff));
        return b.toString();
    }

    /** A note only the owner's private key can open */
    public static String seal(PublicKey publicKey, Map<String, Object> data) throws Exception {
        SecureRandom rnd = new SecureRandom();
        byte[] key = new byte[32];
        byte[] iv = new byte[12];
        rnd.nextBytes(key);
        rnd.nextBytes(iv);
        Cipher aes = Cipher.getInstance("AES/GCM/NoPadding");
        aes.init(Cipher.ENCRYPT_MODE, new SecretKeySpec(key, "AES"), new GCMParameterSpec(128, iv));
        byte[] sealed = aes.doFinal(Json.stringify(data).getBytes(StandardCharsets.UTF_8));
        byte[] body = Arrays.copyOf(sealed, sealed.length - 16);
        byte[] tag = Arrays.copyOfRange(sealed, sealed.length - 16, sealed.length);
        Cipher rsa = Cipher.getInstance("RSA/ECB/OAEPWithSHA-1AndMGF1Padding");
        rsa.init(Cipher.ENCRYPT_MODE, publicKey);
        byte[] sealedKey = rsa.doFinal(key);
        Base64.Encoder e = Base64.getEncoder();
        return "v1." + e.encodeToString(sealedKey) + "." + e.encodeToString(iv) + "." + e.encodeToString(tag) + "." + e.encodeToString(body);
    }

    /** What to tell the owner, whether it's allowed, and where to send it */
    public static final class Reporter {
        private final Supplier<Map<String, Object>> status;
        private final BooleanSupplier enabled;
        private final String keyUrl;
        private final String ntfy;
        private PublicKey key = null;
        private long keyAt = Long.MIN_VALUE / 2;
        private boolean keyOk = false;
        private long sentAt = Long.MIN_VALUE / 2;
        private volatile boolean pending = false;
        private volatile int changes = 0;
        /** Off in the tests: they must never post to the real owner's list */
        public volatile boolean allowed = true;
        private boolean busy = false;
        private Thread loop;
        /** For the tests */
        java.util.function.LongSupplier now = System::currentTimeMillis;

        public Reporter(Supplier<Map<String, Object>> status, BooleanSupplier enabled, String keyUrl, String ntfy) {
            this.status = status;
            this.enabled = enabled;
            this.keyUrl = keyUrl == null ? KEY_URL : keyUrl;
            this.ntfy = ntfy == null ? NTFY : ntfy;
        }

        private PublicKey ownerKey() {
            long t = now.getAsLong();
            if (t - keyAt < (keyOk ? KEY_FRESH_MS : KEY_RETRY_MS)) return key;
            keyAt = t;
            try (Http.Fetched res = Http.get(keyUrl + "?t=" + t, Http.headers("Cache-Control", "no-cache"), 15000)) {
                PublicKey found = res.ok() ? readKey(res.text()) : null;
                keyOk = found != null;
                if (found != null) key = found;
                else if (res.status == 404) key = null; // taken down: stop telling anyone
            } catch (Exception e) {
                keyOk = false;
            }
            return key;
        }

        public void tick() {
            synchronized (this) {
                if (busy) return;
                busy = true;
            }
            try {
                if (!allowed || !enabled.getAsBoolean()) return;
                long t = now.getAsLong();
                if (!pending && t - sentAt < CHECK_IN_MS) return;
                PublicKey k = ownerKey();
                if (k == null) return;
                Map<String, Object> s = status.get();
                Map<String, Object> note = Json.of("v", 1, "id", s.get("id"), "name", s.get("name"), "version", s.get("version"),
                        "local", s.get("local"), "internet", s.get("internet"), "at", t);
                byte[] body = seal(k, note).getBytes(StandardCharsets.UTF_8);
                try (Http.Fetched res = Http.fetch(ntfy + "/" + topicFor(k), "POST", Http.headers("Content-Type", "text/plain"), body, 15000)) {
                    if (res.ok()) { sentAt = t; pending = false; }
                }
            } catch (Exception ignored) {
                // no internet: it tries again later, and never breaks the jukebox
            } finally {
                synchronized (this) { busy = false; }
            }
        }

        /** The name or a link changed: tell the owner soon */
        public void changed() { pending = true; changes++; }

        public synchronized void start() {
            if (loop != null) return;
            loop = new Thread(() -> {
                try {
                    Thread.sleep(20000);
                    while (true) {
                        int seen = changes;
                        tick();
                        // Every 5 minutes; sooner after a new change (not over and over while offline)
                        for (int i = 0; i < 60 && changes == seen; i++) Thread.sleep(5000);
                        if (changes != seen) Thread.sleep(5000);
                    }
                } catch (InterruptedException ignored) {
                }
            }, "owner-check-in");
            loop.setDaemon(true);
            loop.start();
        }

        public synchronized void stop() {
            if (loop != null) loop.interrupt();
            loop = null;
        }
    }
}
