export type Permission = 'view' | 'control' | 'admin';
export interface Principal { id: string; permissions: readonly Permission[]; }
export const administrator: Principal = { id: 'local-admin', permissions: ['view', 'control', 'admin'] };
// Single-user v1. Keep ownership and permissions explicit for future account support.
export function authorize(principal: Principal | undefined, permission: Permission, owner = administrator.id) {
  return !!principal && principal.id === owner && principal.permissions.includes(permission);
}
