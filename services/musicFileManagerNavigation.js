export function enterDirectory(path, entry) {
  if (!entry?.isDirectory || !entry.uri) return path;
  if (path[path.length - 1]?.uri === entry.uri) return path;
  return [...path, { uri: entry.uri, name: entry.name }];
}

export function navigateToBreadcrumb(path, index) {
  if (!Number.isInteger(index) || index < 0 || index >= path.length) return path;
  return path.slice(0, index + 1);
}

export function navigateToParent(path) {
  return path.length > 1 ? path.slice(0, -1) : path;
}
