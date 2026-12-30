/**
 * iOS 27 closes an app at launch when it was built with that SDK and does not use UIKit's scene
 * life cycle. Expo 56 generates a project without it, so this plugin adds the two missing pieces:
 * the scene manifest in Info.plist, and a SceneDelegate that creates the window React Native
 * starts in. Drop it once the project moves to an Expo version whose template has its own.
 */
const {withAppDelegate, withInfoPlist} = require('expo/config-plugins');

const SCENE_DELEGATE_NAME = 'SceneDelegate';

const SCENE_MANIFEST = {
  UIApplicationSupportsMultipleScenes: false,
  UISceneConfigurations: {
    UIWindowSceneSessionRoleApplication: [
      {
        UISceneConfigurationName: 'Default Configuration',
        UISceneDelegateClassName: `$(PRODUCT_MODULE_NAME).${SCENE_DELEGATE_NAME}`,
      },
    ],
  },
};

/** The template's window start-up, which moves to the scene delegate. */
const WINDOW_STARTUP =
  /\n*#if os\(iOS\) \|\| os\(tvOS\)\n\s*window = UIWindow\(frame: UIScreen\.main\.bounds\)\n\s*factory\.startReactNative\([\s\S]*?\)\n#endif\n*/;

const SCENE_DELEGATE = `
class ${SCENE_DELEGATE_NAME}: UIResponder, UIWindowSceneDelegate {
  var window: UIWindow?

  func scene(
    _ scene: UIScene,
    willConnectTo session: UISceneSession,
    options connectionOptions: UIScene.ConnectionOptions
  ) {
    guard let windowScene = scene as? UIWindowScene,
      let appDelegate = UIApplication.shared.delegate as? AppDelegate else {
      return
    }
    let window = UIWindow(windowScene: windowScene)
    self.window = window
    appDelegate.window = window
    appDelegate.reactNativeFactory?.startReactNative(
      withModuleName: "main",
      in: window,
      launchOptions: launchOptions(from: connectionOptions))
  }

  // Links reach the scene now. The app delegate already hands them to Expo and React Native.
  func scene(_ scene: UIScene, openURLContexts URLContexts: Set<UIOpenURLContext>) {
    for context in URLContexts {
      _ = UIApplication.shared.delegate?.application?(
        UIApplication.shared, open: context.url, options: [:])
    }
  }

  func scene(_ scene: UIScene, continue userActivity: NSUserActivity) {
    _ = UIApplication.shared.delegate?.application?(
      UIApplication.shared, continue: userActivity, restorationHandler: { _ in })
  }

  /// React Native reads the link that opened the app from these options.
  private func launchOptions(
    from connectionOptions: UIScene.ConnectionOptions
  ) -> [UIApplication.LaunchOptionsKey: Any] {
    var options: [UIApplication.LaunchOptionsKey: Any] = [:]
    if let url = connectionOptions.urlContexts.first?.url {
      options[.url] = url
    }
    if let activity = connectionOptions.userActivities.first {
      options[.userActivityDictionary] = [
        UIApplication.LaunchOptionsKey.userActivityType.rawValue: activity.activityType,
        "UIApplicationLaunchOptionsUserActivityKey": activity,
      ]
    }
    return options
  }
}
`;

/** Moves window creation out of a Swift app delegate. Safe to run on its own output. */
function useSceneDelegate(appDelegate) {
  if (appDelegate.includes(`class ${SCENE_DELEGATE_NAME}:`)) return appDelegate;
  if (!WINDOW_STARTUP.test(appDelegate)) {
    throw new Error(
      'withSceneLifecycle could not find where AppDelegate.swift creates its window. ' +
        'Expo changed its template: update or remove plugins/withSceneLifecycle.cjs.',
    );
  }
  return `${appDelegate.replace(WINDOW_STARTUP, '\n\n').trimEnd()}\n${SCENE_DELEGATE}`;
}

function withSceneLifecycle(config) {
  const withManifest = withInfoPlist(config, plist => {
    plist.modResults.UIApplicationSceneManifest = SCENE_MANIFEST;
    return plist;
  });
  return withAppDelegate(withManifest, delegate => {
    if (delegate.modResults.language !== 'swift') {
      throw new Error('withSceneLifecycle only supports a Swift AppDelegate.');
    }
    delegate.modResults.contents = useSceneDelegate(delegate.modResults.contents);
    return delegate;
  });
}

module.exports = withSceneLifecycle;
module.exports.SCENE_MANIFEST = SCENE_MANIFEST;
module.exports.useSceneDelegate = useSceneDelegate;
