// Builds the CB Enhancements Fabric mod (Minecraft 1.21.1, intermediary names) with plain javac.
// Compiles against generated stubs that mirror intermediary-named Minecraft classes.
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const ROOT = path.join(__dirname, '..');
const WORK = path.join(ROOT, '.tools', 'modwork');
const JDK_BIN = path.join(ROOT, '.tools', 'jdk', 'jdk-21.0.13.1+2', 'bin');
const JAVAC = path.join(JDK_BIN, 'javac.exe');
const JAR = path.join(JDK_BIN, 'jar.exe');
const OUT = path.join(__dirname, 'build');
const GEN = path.join(OUT, 'gen');
const CLASSES = path.join(OUT, 'classes');
const JAR_FILE = path.join(OUT, 'cbfeatures.jar');

const STUBS = {
  'net/minecraft/class_310.java': `package net.minecraft;
public class class_310 {
    public net.minecraft.class_315 field_1690;
    public net.minecraft.class_437 field_1755;
    public static net.minecraft.class_310 method_1551() { return null; }
    public net.minecraft.class_1041 method_22683() { return null; }
    public void method_1574() {}
}
`,
  'net/minecraft/class_315.java': `package net.minecraft;
public class class_315 {
    public final net.minecraft.class_7172 field_1870 = null;
    public net.minecraft.class_7172 method_42503() { return null; }
    public int method_38521() { return 0; }
}
`,
  'net/minecraft/class_7172.java': `package net.minecraft;
public class class_7172 {
    public void method_41748(Object value) {}
    public Object method_41753() { return null; }
}
`,
  'net/minecraft/class_1041.java': `package net.minecraft;
public class class_1041 {
    public long method_4490() { return 0L; }
}
`,
  'net/minecraft/class_3675.java': `package net.minecraft;
public class class_3675 {
    public static boolean method_15987(long window, int key) { return false; }
}
`,
  'net/minecraft/class_757.java': `package net.minecraft;
public class class_757 {
    public double method_3196(net.minecraft.class_4184 camera, float tickDelta, boolean changingFov) { return 0; }
    public float method_3193() { return 0; }
}
`,
  'net/minecraft/class_4184.java': `package net.minecraft;
public class class_4184 {
}
`,
  'net/minecraft/class_312.java': `package net.minecraft;
public class class_312 {
}
`,
  'net/minecraft/class_437.java': `package net.minecraft;
public class class_437 {
}
`,
};

function walk(dir, out) {
  for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, ent.name);
    if (ent.isDirectory()) walk(p, out);
    else if (ent.name.endsWith('.java')) out.push(p);
  }
  return out;
}

fs.rmSync(OUT, { recursive: true, force: true });
fs.mkdirSync(GEN, { recursive: true });
fs.mkdirSync(CLASSES, { recursive: true });
for (const [rel, content] of Object.entries(STUBS)) {
  const p = path.join(GEN, rel);
  fs.mkdirSync(path.dirname(p), { recursive: true });
  fs.writeFileSync(p, content);
}

const sources = [...walk(path.join(__dirname, 'src'), []), ...walk(GEN, [])];
const cp = [path.join(WORK, 'sponge-mixin.jar'), path.join(WORK, 'fabric-loader.jar')].join(';');
try {
  execFileSync(JAVAC, ['-encoding', 'UTF-8', '-proc:none', '-cp', cp, '-d', CLASSES, ...sources], { stdio: 'pipe' });
} catch (e) {
  console.error('JAVAC FAILED');
  console.error(String(e.stdout || ''));
  console.error(String(e.stderr || ''));
  process.exit(1);
}
console.log('compiled', sources.length, 'files');

try {
  fs.rmSync(JAR_FILE, { force: true });
  execFileSync(JAR, ['--create', '--file', JAR_FILE, '-C', CLASSES, 'cbfeatures', '-C', path.join(__dirname, 'resources'), '.'], { stdio: 'pipe' });
} catch (e) {
  console.error('JAR FAILED', String(e.stderr || ''));
  process.exit(1);
}
const assets = path.join(ROOT, 'src', 'main', 'mod-assets');
fs.mkdirSync(assets, { recursive: true });
fs.copyFileSync(JAR_FILE, path.join(assets, 'cbfeatures.jar'));
console.log('built', JAR_FILE, fs.statSync(JAR_FILE).size, 'bytes -> copied to src/main/mod-assets/cbfeatures.jar');
