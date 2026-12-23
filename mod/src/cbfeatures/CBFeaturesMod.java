package cbfeatures;

import net.fabricmc.api.ClientModInitializer;

public class CBFeaturesMod implements ClientModInitializer {
    @Override
    public void onInitializeClient() {
        Config.load();
        System.out.println("[cbfeatures] CB Enhancements initialized");
    }
}
