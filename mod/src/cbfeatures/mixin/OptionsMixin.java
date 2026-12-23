package cbfeatures.mixin;

import cbfeatures.Config;
import net.minecraft.class_315;
import org.spongepowered.asm.mixin.Mixin;
import org.spongepowered.asm.mixin.injection.At;
import org.spongepowered.asm.mixin.injection.Inject;
import org.spongepowered.asm.mixin.injection.callback.CallbackInfoReturnable;

@Mixin(class_315.class)
public abstract class OptionsMixin {
    // getEffectiveRenderDistance() -> int
    @Inject(method = "method_38521()I", at = @At("RETURN"), cancellable = true)
    private void cbfeatures$farEffectiveDistance(CallbackInfoReturnable<Integer> cir) {
        Config.load();
        if (!Config.farEnabled) {
            return;
        }
        int far = Math.max(2, Math.min(32, Config.farDistance));
        int orig = cir.getReturnValue();
        if (orig < far) {
            cir.setReturnValue(far);
        }
    }
}
