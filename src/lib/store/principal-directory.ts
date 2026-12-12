/** A removed account (auth_users.disabled_at set) resolves to no principal: fail closed. */
export const LOAD_PRINCIPAL_SQL = `SELECT p.id AS id, p.subject AS subject, p.kind AS kind,
            COALESCE((
              SELECT json_group_array(role) FROM roles WHERE principal_id = p.id
            ), '[]') AS roles,
            COALESCE((
              SELECT json_group_array(department) FROM departments WHERE principal_id = p.id
            ), '[]') AS departments
     FROM principals p
     WHERE p.subject = ? AND p.kind = ?
       AND NOT EXISTS (SELECT 1 FROM auth_users u WHERE u.id = p.id AND u.disabled_at IS NOT NULL)`;

export type PrincipalDirectoryRow = {
  id: string;
  subject: string;
  kind: "user" | "service_token";
  roles: string | string[];
  departments: string | string[];
};
