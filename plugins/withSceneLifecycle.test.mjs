import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import {createRequire} from 'node:module';
import test from 'node:test';

const require = createRequire(import.meta.url);
const {SCENE_MANIFEST, useSceneDelegate} = require('./withSceneLifecycle.cjs');

const TEMPLATE = `internal import Expo
import React

@main
class AppDelegate: ExpoAppDelegate {
  var window: UIWindow?
  var reactNativeFactory: RCTReactNativeFactory?

  public override func application(
    _ application: UIApplication,
    didFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey: Any]? = nil
  ) -> Bool {
    let factory = ExpoReactNativeFactory(delegate: delegate)
    reactNativeFactory = factory

#if os(iOS) || os(tvOS)
    window = UIWindow(frame: UIScreen.main.bounds)
    factory.startReactNative(
      withModuleName: "main",
      in: window,
      launchOptions: launchOptions)
#endif

    return super.application(application, didFinishLaunchingWithOptions: launchOptions)
  }
}
`;

test('React Native starts in the scene window instead of the app delegate', () => {
  const result = useSceneDelegate(TEMPLATE);
  const [appDelegate, sceneDelegate] = result.split('class SceneDelegate:');
  assert.doesNotMatch(appDelegate, /startReactNative|UIScreen\.main/);
  assert.match(appDelegate, /reactNativeFactory = factory\n\n {4}return super\.application/);
  assert.match(sceneDelegate, /UIWindow\(windowScene: windowScene\)/);
  assert.match(sceneDelegate, /reactNativeFactory\?\.startReactNative\(/);
  assert.match(sceneDelegate, /openURLContexts/);
});

test('running the plugin again changes nothing', () => {
  const once = useSceneDelegate(TEMPLATE);
  assert.equal(useSceneDelegate(once), once);
});

test('an unknown app delegate stops the build instead of shipping an app that cannot open', () => {
  assert.throws(() => useSceneDelegate('class AppDelegate {}'), /could not find where/);
});

test('the manifest names the generated class and the app uses the plugin', async () => {
  const [configuration] =
    SCENE_MANIFEST.UISceneConfigurations.UIWindowSceneSessionRoleApplication;
  assert.equal(
    configuration.UISceneDelegateClassName,
    '$(PRODUCT_MODULE_NAME).SceneDelegate',
  );
  const app = JSON.parse(await fs.readFile(new URL('../app.json', import.meta.url), 'utf8'));
  assert.ok(app.expo.plugins.includes('./plugins/withSceneLifecycle.cjs'));
});
