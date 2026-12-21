const fs = require('fs');
const path = require('path');
const { withDangerousMod } = require('@expo/config-plugins');

function withMediaNotificationIcon(config) {
  return withDangerousMod(config, [
    'android',
    async (modConfig) => {
      const source = path.join(
        modConfig.modRequest.projectRoot,
        'assets',
        'notification-icon.png'
      );
      const drawableDirectory = path.join(
        modConfig.modRequest.platformProjectRoot,
        'app',
        'src',
        'main',
        'res',
        'drawable-nodpi'
      );

      fs.mkdirSync(drawableDirectory, { recursive: true });
      fs.copyFileSync(
        source,
        path.join(drawableDirectory, 'media3_icon_circular_play.png')
      );

      return modConfig;
    },
  ]);
}

module.exports = withMediaNotificationIcon;
