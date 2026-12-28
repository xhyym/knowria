// 沙箱预置库入口：由 scripts/build-sandbox-libs.mjs 用 esbuild 打包为单文件 sandbox-libs.cjs。
// 打包后放在沙箱目录外（storageRoot/.sandboxes/.runtime/），通过 --require bridge.cjs 受控加载，
// 用户脚本本身仍受 Node --permission 限制（无法 require 沙箱外的 node_modules 或任意文件）。
module.exports = {
  ExcelJS: require('exceljs'),
  docx: require('docx'),
  PptxGenJS: require('pptxgenjs'),
};
