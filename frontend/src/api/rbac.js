// Thin wrapper around the RBAC endpoints (see the Roles & Permissions spec, section 6).
import api from './client';

// DRF list endpoints may or may not be paginated; always hand back an array.
export const asList = (data) => (Array.isArray(data) ? data : (data?.results || []));

export const rbacApi = {
  // Catalog of modules/permissions/scopes - any authenticated user
  getCatalog: () => api.get('rbac/catalog/').then((r) => r.data),

  // Roles
  listRoles: () => api.get('roles/').then((r) => asList(r.data)),
  getRole: (id) => api.get(`roles/${id}/`).then((r) => r.data),
  createRole: (body) => api.post('roles/', body).then((r) => r.data),
  updateRole: (id, body) => api.patch(`roles/${id}/`, body).then((r) => r.data),
  deleteRole: (id, reassignTo) =>
    api.delete(`roles/${id}/`, { params: reassignTo ? { reassign_to: reassignTo } : undefined }),
  cloneRole: (id, name) => api.post(`roles/${id}/clone/`, { name }).then((r) => r.data),
  roleUsers: (id) => api.get(`roles/${id}/users/`).then((r) => asList(r.data)),
  assignRole: (id, userIds) => api.post(`roles/${id}/assign/`, { user_ids: userIds }).then((r) => r.data),

  // Matrix
  getMatrix: () => api.get('rbac/matrix/').then((r) => r.data),
  patchMatrix: (changes) => api.patch('rbac/matrix/', { changes }).then((r) => r.data),

  // Audit (DRF paginated)
  getAudit: (params) => api.get('rbac/audit/', { params }).then((r) => r.data),

  // Users
  listUsers: () => api.get('users/').then((r) => asList(r.data)),
  updateUser: (id, body) => api.patch(`users/${id}/`, body).then((r) => r.data),
  createUser: (body) => api.post('users/', body).then((r) => r.data),
  deleteUser: (id) => api.delete(`users/${id}/`),
  effectivePermissions: (id) => api.get(`users/${id}/effective_permissions/`).then((r) => r.data),
};

export default rbacApi;
