import manifest from './display-image-manifest.json'
import { createDisplayImageUrl } from './display-image-core.mjs'

// 仅管理后台客户端组件使用（路由级代码分割，不进入前台商品/列表页 bundle）。
export const displayImageUrl = createDisplayImageUrl(manifest)
