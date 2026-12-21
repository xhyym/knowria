import { createHash } from 'node:crypto';

/** 使用稳定且不可逆的实体标识，避免把任意长度的用户 ID 塞进同步键。 */
export function createKnowledgeBasePermissionEntityId(knowledgeBaseId: string, userId: string): string {
  return createHash('sha256').update(knowledgeBaseId, 'utf8').update('\0').update(userId, 'utf8').digest('hex');
}
