const freeSystemThemes = new Set(['system', 'light', 'dark']);
const premiumSystemThemes = new Set([
    'ironForge',
    'cyberPulse',
    'matchaStudio',
    'goldenHour',
    'velvetRose',
    'sunsetVapor',
    'arcticFrost',
    'midnightBerry',
]);
const systemThemes = new Set([...freeSystemThemes, ...premiumSystemThemes]);

const normalizeSystemTheme = (theme, premium) => {
    if (!systemThemes.has(theme) || (!premium && !freeSystemThemes.has(theme))) {
        return 'system';
    }
    return theme;
};

module.exports = { systemThemes, freeSystemThemes, normalizeSystemTheme };
