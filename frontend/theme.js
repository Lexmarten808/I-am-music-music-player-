// Centralized dark theme design tokens for I am music.
export const colors = {
  // Background layers
  bgPrimary: '#09090F',
  bgSecondary: '#10101A',
  bgElevated: '#171726',
  bgModal: '#0D0C16',
  bgOverlay: 'rgba(9, 9, 15, 0.92)',

  // Surface layers
  surface: '#151523',
  surfaceHover: '#1D1D30',
  surfacePressed: '#26263D',
  surfaceMiniPlayer: 'rgba(22, 20, 36, 0.97)',
  surfaceTabBar: 'rgba(14, 14, 23, 0.98)',

  // Borders
  border: 'rgba(255, 255, 255, 0.08)',
  borderSubtle: 'rgba(255, 255, 255, 0.04)',
  borderAccent: 'rgba(139, 92, 246, 0.38)',

  // Purple accent palette
  accent: '#8B5CF6',
  accentBright: '#A78BFA',
  accentDeep: '#6D28D9',
  accentSoft: '#C4B5FD',
  accentMuted: 'rgba(139, 92, 246, 0.16)',
  accentSubtle: 'rgba(139, 92, 246, 0.08)',
  accentGlow: 'rgba(139, 92, 246, 0.28)',

  // Text hierarchy
  textPrimary: '#F5F5FA',
  textSecondary: '#A4A4BE',
  textMuted: '#6E6E8A',
  textOnAccent: '#FFFFFF',

  // Semantic colors
  error: '#F87171',
  errorBg: 'rgba(248, 113, 113, 0.12)',
  success: '#34D399',
};

export const typography = {
  display: {
    fontSize: 26,
    fontWeight: '700',
    letterSpacing: -0.4,
    color: colors.textPrimary,
  },
  screenTitle: {
    fontSize: 22,
    fontWeight: '700',
    letterSpacing: -0.3,
    color: colors.textPrimary,
  },
  sectionTitle: {
    fontSize: 16,
    fontWeight: '600',
    letterSpacing: -0.1,
    color: colors.textPrimary,
  },
  trackTitle: {
    fontSize: 15,
    fontWeight: '600',
    color: colors.textPrimary,
  },
  trackArtist: {
    fontSize: 13,
    fontWeight: '400',
    color: colors.textSecondary,
  },
  body: {
    fontSize: 14,
    fontWeight: '400',
    color: colors.textSecondary,
  },
  caption: {
    fontSize: 12,
    fontWeight: '500',
    color: colors.textMuted,
  },
  micro: {
    fontSize: 11,
    fontWeight: '600',
    color: colors.textMuted,
  },
  tabular: {
    fontVariant: ['tabular-nums'],
  },
};

export const spacing = {
  xs: 4,
  sm: 8,
  md: 12,
  lg: 16,
  xl: 20,
  xxl: 28,
  xxxl: 36,
};

export const radii = {
  xs: 6,
  sm: 10,
  md: 14,
  lg: 18,
  xl: 24,
  pill: 999,
};

export const shadows = {
  card: {
    shadowColor: '#000000',
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.25,
    shadowRadius: 8,
    elevation: 4,
  },
  miniPlayer: {
    shadowColor: '#000000',
    shadowOffset: { width: 0, height: -2 },
    shadowOpacity: 0.35,
    shadowRadius: 12,
    elevation: 10,
  },
  accentButton: {
    shadowColor: colors.accentDeep,
    shadowOffset: { width: 0, height: 6 },
    shadowOpacity: 0.45,
    shadowRadius: 14,
    elevation: 8,
  },
  artwork: {
    shadowColor: '#000000',
    shadowOffset: { width: 0, height: 14 },
    shadowOpacity: 0.55,
    shadowRadius: 24,
    elevation: 14,
  },
};

export const layout = {
  songItemHeight: 72,
  miniPlayerHeight: 68,
  tabBarHeight: 58,
  headerHeight: 56,
};

const theme = {
  colors,
  typography,
  spacing,
  radii,
  shadows,
  layout,
};

export default theme;
