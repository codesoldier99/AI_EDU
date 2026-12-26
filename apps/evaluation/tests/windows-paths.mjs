// Windows 下 WebR worker 使用盘符路径动态导入 R 模块。仅在复算子进程中转换为文件 URL。
import { registerHooks } from 'node:module'
import { pathToFileURL } from 'node:url'
import { isAbsolute } from 'node:path'
if (process.platform === 'win32') {
  registerHooks({
    resolve(specifier, context, next) {
      return next(isAbsolute(specifier) ? pathToFileURL(specifier).href : specifier, context)
    }
  })
}
