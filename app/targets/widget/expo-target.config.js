/** @type {import('@bacons/apple-targets/app.plugin').ConfigFunction} */
module.exports = (config) => ({
  type: 'widget',
  name: 'UbuntuWidget',
  displayName: 'UBUNTU',
  // Interactive lock screen widgets + containerBackground: iOS 17.
  deploymentTarget: '17.0',
  colors: {
    $accent: '#C03028',
    $widgetBackground: '#E8DFC8',
  },
  // Same app group as the app: the session state is shared there.
  entitlements: {
    'com.apple.security.application-groups':
      config.ios.entitlements['com.apple.security.application-groups'],
  },
});
