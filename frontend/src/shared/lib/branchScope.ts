/** Keep an explicitly selected branch attached to an in-app destination. */
export function withBranchScope(path: string, branchScope: string | undefined): string {
  if (!branchScope) return path;

  const hashIndex = path.indexOf('#');
  const beforeHash = hashIndex === -1 ? path : path.slice(0, hashIndex);
  const hash = hashIndex === -1 ? '' : path.slice(hashIndex);
  const queryIndex = beforeHash.indexOf('?');
  const pathname = queryIndex === -1 ? beforeHash : beforeHash.slice(0, queryIndex);
  const query = queryIndex === -1 ? '' : beforeHash.slice(queryIndex + 1);
  const params = new URLSearchParams(query);
  params.set('branch', branchScope);

  return `${pathname}?${params.toString()}${hash}`;
}
