package cbfeatures;

import net.fabricmc.loader.api.FabricLoader;

import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/** Reads config/cbfeatures.json (written by the CBlauncher settings). */
public final class Config {
    public static volatile boolean loaded = false;
    public static volatile boolean zoomEnabled = true;
    public static volatile boolean farEnabled = true;
    public static volatile double zoomFactor = 3.0;
    public static volatile String zoomKey = "C";
    public static volatile int farDistance = 24;
    public static volatile int zoomKeyCode = 67;

    private Config() {}

    public static synchronized void load() {
        if (loaded) {
            return;
        }
        loaded = true;
        try {
            Path path = FabricLoader.getInstance().getConfigDir().resolve("cbfeatures.json");
            if (Files.exists(path)) {
                String text = new String(Files.readAllBytes(path), StandardCharsets.UTF_8);
                zoomEnabled = boolVal(text, "zoomEnabled", zoomEnabled);
                farEnabled = boolVal(text, "farEnabled", farEnabled);
                zoomFactor = clamp(numVal(text, "zoomFactor", zoomFactor), 1.25, 16.0);
                farDistance = (int) Math.round(clamp(numVal(text, "farDistance", farDistance), 2, 32));
                zoomKey = strVal(text, "zoomKey", zoomKey);
            }
        } catch (Throwable ignored) {
        }
        zoomKeyCode = parseKey(zoomKey);
        System.out.println("[cbfeatures] config: zoom=" + zoomEnabled + " key=" + zoomKey + " x" + zoomFactor + " far=" + farEnabled + " dist=" + farDistance);
    }

    private static double clamp(double v, double lo, double hi) {
        return Math.max(lo, Math.min(hi, v));
    }

    private static boolean boolVal(String text, String key, boolean def) {
        Matcher m = Pattern.compile("\"" + key + "\"\\s*:\\s*(true|false)").matcher(text);
        return m.find() ? Boolean.parseBoolean(m.group(1)) : def;
    }

    private static double numVal(String text, String key, double def) {
        Matcher m = Pattern.compile("\"" + key + "\"\\s*:\\s*(-?[0-9]+(?:\\.[0-9]+)?)").matcher(text);
        try {
            return m.find() ? Double.parseDouble(m.group(1)) : def;
        } catch (Throwable t) {
            return def;
        }
    }

    private static String strVal(String text, String key, String def) {
        Matcher m = Pattern.compile("\"" + key + "\"\\s*:\\s*\"([^\"]*)\"").matcher(text);
        return m.find() ? m.group(1) : def;
    }

    /** GLFW key codes without depending on LWJGL classes at compile time. */
    static int parseKey(String name) {
        if (name == null) {
            return 67;
        }
        String n = name.trim().toUpperCase();
        if (n.length() == 1) {
            char c = n.charAt(0);
            if (c >= 'A' && c <= 'Z') {
                return 65 + (c - 'A');
            }
            if (c >= '0' && c <= '9') {
                return 48 + (c - '0');
            }
        }
        switch (n) {
            case "SPACE": return 32;
            case "TAB": return 258;
            case "CAPS_LOCK": return 280;
            case "LEFT_SHIFT": return 340;
            case "LEFT_CONTROL": return 341;
            case "LEFT_ALT": return 342;
            case "RIGHT_SHIFT": return 344;
            case "RIGHT_CONTROL": return 345;
            case "RIGHT_ALT": return 346;
            case "UP": return 265;
            case "DOWN": return 264;
            case "LEFT": return 263;
            case "RIGHT": return 262;
            default:
                break;
        }
        if (n.matches("F([1-9]|1[0-2])")) {
            return 289 + Integer.parseInt(n.substring(1));
        }
        return 67;
    }
}
