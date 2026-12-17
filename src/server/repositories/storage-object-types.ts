export interface StorageObjectRecord {
  id: string;
  documentId: string;
  knowledgeBaseId: string;
  providerId: string;
  objectKey: string;
  sizeBytes: number;
  contentType: string;
  checksum: string;
  status: 'pending' | 'ready' | 'pending-delete' | 'error';
  lastError?: string;
}
