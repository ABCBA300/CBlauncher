package cbfeatures;

import net.minecraft.class_310;
import net.minecraft.class_3675;

/** Smooth zoom state (values are target field-of-view divisors). */
public final class ZoomState {
    public static volatile double current = 1.0;
    private static long lastNs = 0L;

    private ZoomState() {}

    public static boolean isKeyDown() {
        try {
            class_310 mc = class_310.method_1551();
            if (mc == null) {
                return false;
            }
            long handle = mc.method_22683().method_4490();
            return class_3675.method_15987(handle, Config.zoomKeyCode);
        } catch (Throwable t) {
            return false;
        }
    }

    public static synchronized void update(boolean held) {
        long now = System.nanoTime();
        double dt = lastNs == 0L ? 0.016 : Math.min(0.25, (now - lastNs) / 1.0E9);
        lastNs = now;
        double target = held ? Config.zoomFactor : 1.0;
        double speed = held ? 16.0 : 11.0;
        current += (target - current) * Math.min(1.0, dt * speed);
        if (Math.abs(current - target) < 0.002) {
            current = target;
        }
    }

    public static void adjustScroll(double yOffset) {
        double f = Config.zoomFactor;
        if (yOffset > 0) {
            f *= 1.12;
        } else if (yOffset < 0) {
            f /= 1.12;
        }
        f = Math.max(1.25, Math.min(16.0, f));
        Config.zoomFactor = Math.round(f * 100.0) / 100.0;
    }
}
