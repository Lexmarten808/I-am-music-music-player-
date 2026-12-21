import React, { useEffect, useState } from 'react';
import { Image, StyleSheet, View } from 'react-native';
import { MaterialIcons } from '@expo/vector-icons';
import { colors, radii } from '../theme';

function ArtworkImage({ uri, size = 48, borderRadius = radii.sm, iconSize, style }) {
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    setFailed(false);
  }, [uri]);

  const resolvedIconSize = iconSize || Math.round(size * 0.44);

  if (uri && !failed) {
    return (
      <Image
        source={{ uri }}
        style={[
          styles.image,
          { width: size, height: size, borderRadius },
          style,
        ]}
        resizeMode="cover"
        onError={() => setFailed(true)}
      />
    );
  }

  return (
    <View
      style={[
        styles.placeholder,
        { width: size, height: size, borderRadius },
        style,
      ]}
    >
      <MaterialIcons name="music-note" size={resolvedIconSize} color={colors.accentBright} />
    </View>
  );
}

const styles = StyleSheet.create({
  image: {
    backgroundColor: colors.bgElevated,
  },
  placeholder: {
    backgroundColor: colors.bgElevated,
    borderWidth: 1,
    borderColor: colors.border,
    alignItems: 'center',
    justifyContent: 'center',
  },
});

export default React.memo(ArtworkImage);
