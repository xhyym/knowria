/** 所有仓储调用统一返回 Promise，SQLite 和云端适配器共用同一调用链。 */
export type RepositoryPort<Methods extends object> = {
  [Method in keyof Methods]: Methods[Method] extends (...args: infer Arguments) => infer Result
    ? (...args: Arguments) => Promise<Awaited<Result>>
    : never;
};
