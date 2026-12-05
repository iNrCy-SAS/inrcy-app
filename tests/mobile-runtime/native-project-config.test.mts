import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, existsSync } from "node:fs";
import { resolve } from "node:path";

const root = resolve(import.meta.dirname, "../..");
const read = (relativePath: string) => readFileSync(resolve(root, relativePath), "utf8");

test("the native frameworks resolve the same patched Capacitor version as the JS lock", () => {
  const lock = JSON.parse(read("package-lock.json"));
  const coreVersion = lock.packages["node_modules/@capacitor/core"].version as string;
  const [major, minor, patch] = coreVersion.split(".").map(Number);
  // GHSA-rvm3-566m-v7fv: 8.5.0 was vulnerable even with CapacitorHttp disabled.
  // Keep this check about the patched branch, rather than one golden patch number.
  assert.equal(major, 8);
  assert.ok(minor > 5 || (minor === 5 && patch >= 1));
  for (const platform of ["core", "android", "ios", "cli"]) {
    const installed = JSON.parse(read(`node_modules/@capacitor/${platform}/package.json`));
    assert.equal(installed.version, coreVersion, `${platform} must resolve the reviewed version`);
    assert.equal(lock.packages[`node_modules/@capacitor/${platform}`].version, coreVersion);
  }
  const swiftManifest = read("ios/App/CapApp-SPM/Package.swift");
  const swiftVersion = swiftManifest.match(/capacitor-swift-pm\.git",\s*exact:\s*"([^"]+)"/)?.[1];
  assert.equal(swiftVersion, coreVersion, "npm alone must not leave the iOS native framework unpatched");
  assert.match(read("android/capacitor.settings.gradle"), /node_modules\/@capacitor\/android\/capacitor/);
});

test("native project keeps a portable iOS Swift package manifest", () => {
  const packageManifest = read("ios/App/CapApp-SPM/Package.swift");
  assert.doesNotMatch(packageManifest, /path:\s*"[^"]*\\/);
  assert.match(packageManifest, /path:\s*"\.\.\/\.\.\/\.\.\/node_modules\/@capacitor\/app"/);
  assert.match(packageManifest, /path:\s*"\.\.\/\.\.\/\.\.\/node_modules\/@revenuecat\/purchases-capacitor"/);
});

test("native permissions and deep-link registrations match the web runtime", () => {
  const androidManifest = read("android/app/src/main/AndroidManifest.xml");
  const androidStrings = read("android/app/src/main/res/values/strings.xml");
  const iosInfo = read("ios/App/App/Info.plist");

  assert.match(androidManifest, /android\.permission\.CAMERA/);
  assert.match(androidManifest, /android\.permission\.RECORD_AUDIO/);
  assert.match(androidManifest, /android\.permission\.MODIFY_AUDIO_SETTINGS/);
  assert.match(androidManifest, /android\.intent\.action\.VIEW/);
  assert.match(androidManifest, /android\.intent\.category\.BROWSABLE/);
  assert.match(androidManifest, /android:scheme="inrcy"/);
  assert.match(androidManifest, /android:host="app\.inrcy\.com"/);
  assert.match(androidStrings, /<string name="custom_url_scheme">com\.inrcy\.app<\/string>/);

  assert.match(iosInfo, /NSCameraUsageDescription/);
  assert.match(iosInfo, /NSMicrophoneUsageDescription/);
  assert.match(iosInfo, /CFBundleURLSchemes/);
  assert.match(iosInfo, /<string>inrcy<\/string>/);
  assert.match(iosInfo, /<string>com\.inrcy\.app<\/string>/);
});

test("iOS privacy and associated-domain resources are in the target", () => {
  const privacyPath = resolve(root, "ios/App/App/PrivacyInfo.xcprivacy");
  const entitlementsPath = resolve(root, "ios/App/App/App.entitlements");
  const project = read("ios/App/App.xcodeproj/project.pbxproj");
  const privacy = read("ios/App/App/PrivacyInfo.xcprivacy");
  const entitlements = read("ios/App/App/App.entitlements");

  assert.equal(existsSync(privacyPath), true);
  assert.equal(existsSync(entitlementsPath), true);
  assert.match(privacy, /NSPrivacyTracking/);
  assert.match(privacy, /NSPrivacyAccessedAPICategoryUserDefaults/);
  assert.match(entitlements, /com\.apple\.developer\.associated-domains/);
  assert.match(entitlements, /applinks:app\.inrcy\.com/);
  assert.match(project, /PrivacyInfo\.xcprivacy in Resources/);
  assert.match(project, /CODE_SIGN_ENTITLEMENTS = App\/App\.entitlements/);
});

test("Android release signing is fail-closed and never stores credentials in source", () => {
  const gradle = read("android/app/build.gradle");
  const example = read("android/keystore.properties.example");

  assert.match(gradle, /Release signing is not configured/);
  assert.match(gradle, /signingConfig signingConfigs\.release/);
  assert.match(example, /CHANGE_ME/);
  assert.doesNotMatch(gradle, /storePassword\s+["'][^$][^"']+["']/);
});

test("Android and iOS use one Capacitor safe-area source without double-padding the dock", () => {
  const activity = read(
    "android/app/src/main/java/com/inrcy/app/MainActivity.java",
  );
  const capacitorConfig = read("capacitor.config.ts");
  const globals = read("app/globals.css");
  const bottomNav = read("app/dashboard/_components/ResponsiveBottomNav.module.css");
  const runtimeBridge = read("app/_components/NativeRuntimeBridge.tsx");

  assert.match(activity, /setAppearanceLightStatusBars\(true\)/);
  assert.match(activity, /WindowCompat\.setDecorFitsSystemWindows\(getWindow\(\), false\)/);
  assert.match(activity, /getBridge\(\)\.getWebView\(\)\.setBackgroundColor\(Color\.WHITE\)/);
  assert.match(activity, /SystemBars plugin owns the parent inset listener/);
  assert.match(capacitorConfig, /SystemBars:\s*\{[\s\S]*insetsHandling: "css"/);
  assert.match(runtimeBridge, /SystemBars\.setStyle\(\{\s*style: SystemBarsStyle\.Light/);
  assert.doesNotMatch(runtimeBridge, /StatusBar\.setOverlaysWebView|StatusBar\.setBackgroundColor/);
  assert.doesNotMatch(capacitorConfig, /StatusBar:\s*\{/);
  assert.match(globals, /--inrcy-safe-area-top: var\(--safe-area-inset-top, env\(safe-area-inset-top/);
  assert.match(globals, /--inrcy-safe-area-bottom: var\(--safe-area-inset-bottom, env\(safe-area-inset-bottom/);
  assert.match(bottomNav, /var\(--inrcy-safe-area-bottom\)/);
});

test("production Android shell keeps web updates on the deployed app origin", () => {
  const capacitorConfig = read("capacitor.config.ts");

  assert.match(capacitorConfig, /const productionUrl = "https:\/\/app\.inrcy\.com"/);
  assert.match(capacitorConfig, /url: configuredUrl/);
  assert.match(capacitorConfig, /appStartPath: "\/login"/);
});

test("the remote Capacitor launch route has a bundled local placeholder", () => {
  assert.equal(existsSync(resolve(root, "mobile-web/login/index.html")), true);
});
