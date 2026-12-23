package cbfeatures.mixin;

import cbfeatures.Config;
import cbfeatures.ZoomState;
import net.minecraft.class_310;
import net.minecraft.class_312;
import org.spongepowered.asm.mixin.Mixin;
import org.spongepowered.asm.mixin.injection.At;
import org.spongepowered.asm.mixin.injection.Inject;
import org.spongepowered.asm.mixin.injection.callback.CallbackInfo;

@Mixin(class_312.class)
public abstract class MouseMixin {
    // onScroll(long window, double xOffset, double yOffset)
    @Inject(method = "method_1598(JDD)V", at = @At("HEAD"), cancellable = true)
    private void cbfeatures$zoomScroll(long window, double xOffset, double yOffset, CallbackInfo ci) {
        Config.load();
        if (!Config.zoomEnabled || yOffset == 0.0 || !ZoomState.isKeyDown()) {
            return;
        }
        try {
            class_310 mc = class_310.method_1551();
            if (mc == null || mc.field_1755 != null) {
                return;
            }
        } catch (Throwable t) {
            return;
        }
        ZoomState.adjustScroll(yOffset);
        ci.cancel();
    }
}
