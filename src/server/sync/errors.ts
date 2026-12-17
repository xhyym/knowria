/** 同步数据已通过结构校验，但当前实例缺少安全应用它所需的依赖。 */
export class SyncApplicationError extends Error {
  readonly statusCode = 409;

  constructor(message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = 'SyncApplicationError';
  }
}
