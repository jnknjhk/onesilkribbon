import manifest from './display-image-manifest.json'
import { createDisplayImageUrl } from './display-image-core.mjs'

// 服务端专用：manifest 只有 579 条历史映射，不要从 'use client' 文件导入本模块，
// 否则 124 KB 映射会被打进前台客户端包。客户端只通过 display-image-client.mjs
// 处理服务端已解析好的 display-webp-v1 地址；管理后台图片由 display-image-admin.js 解析。
export const displayImageUrl = createDisplayImageUrl(manifest)
