package cbfeatures.mixin;

import cbfeatures.Config;
import net.minecraft.class_310;
import net.minecraft.class_315;
import org.spongepowered.asm.mixin.Mixin;
import org.spongepowered.asm.mixin.Shadow;
import org.spongepowered.asm.mixin.injection.At;
import org.spongepowered.asm.mixin.injection.Inject;
import org.spongepowered.asm.mixin.injection.callback.CallbackInfo;

@Mixin(class_310.class)
public abstract class MinecraftMixin {
    @Shadow
    public class_315 field_1690; // options

    private static boolean cbfeatures$logged = false;
    private static boolean cbfeatures$farApplied = false;

    // tick()
    @Inject(method = "method_1574()V", at = @At("HEAD"))
    private void cbfeatures$onTick(CallbackInfo ci) {
        Config.load();
        if (!cbfeatures$logged) {
            cbfeatures$logged = true;
            System.out.println("[cbfeatures] active: zoom=" + Config.zoomEnabled + " (key " + Config.zoomKey + ", x" + Config.zoomFactor + "), far=" + Config.farEnabled + " (dist " + Config.farDistance + ")");
        }
        if (Config.farEnabled && !cbfeatures$farApplied) {
            cbfeatures$farApplied = true;
            try {
                int target = Math.max(2, Math.min(32, Config.farDistance));
                class_315 opts = this.field_1690;
                // Options.renderDistance() -> OptionInstance (public accessor, the field itself is private)
                net.minecraft.class_7172 rd = opts.method_42503();
                Object cur = rd.method_41753();
                int curValue = cur instanceof Integer ? ((Integer) cur).intValue() : 0;
                if (curValue < target) {
                    rd.method_41748(Integer.valueOf(target));
                    System.out.println("[cbfeatures] far horizon: view distance " + curValue + " -> " + target);
                }
            } catch (Throwable t) {
                System.out.println("[cbfeatures] far apply failed: " + t);
            }
        }
    }
}
