package cbfeatures.mixin;

import cbfeatures.Config;
import cbfeatures.ZoomState;
import net.minecraft.class_757;
import org.spongepowered.asm.mixin.Mixin;
import org.spongepowered.asm.mixin.injection.At;
import org.spongepowered.asm.mixin.injection.Inject;
import org.spongepowered.asm.mixin.injection.callback.CallbackInfoReturnable;

@Mixin(class_757.class)
public abstract class GameRendererMixin {
    // getFov(Camera, float, boolean) -> double
    @Inject(method = "method_3196(Lnet/minecraft/class_4184;FZ)D", at = @At("RETURN"), cancellable = true)
    private void cbfeatures$zoomFov(CallbackInfoReturnable<Double> cir) {
        Config.load();
        if (!Config.zoomEnabled) {
            return;
        }
        boolean held = ZoomState.isKeyDown();
        ZoomState.update(held);
        if (held || ZoomState.current > 1.001) {
            double base = cir.getReturnValue();
            cir.setReturnValue(base / ZoomState.current);
        }
    }

    // getRenderDistance() -> float (used for fog / far clipping)
    @Inject(method = "method_3193()F", at = @At("RETURN"), cancellable = true)
    private void cbfeatures$farFog(CallbackInfoReturnable<Float> cir) {
        Config.load();
        if (!Config.farEnabled) {
            return;
        }
        float orig = cir.getReturnValue();
        float far = Config.farDistance * 16.0F;
        if (orig < far) {
            cir.setReturnValue(far);
        }
    }
}
