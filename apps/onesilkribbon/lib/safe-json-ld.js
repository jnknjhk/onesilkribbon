export function breadcrumbList(steps, origin) {
  return {
    '@type': 'BreadcrumbList',
    itemListElement: steps.map(({ title, path }, index) => ({
      '@type': 'ListItem', position: index + 1, name: title, item: new URL(path, origin).href,
    })),
  }
}

// Keep JSON data inside its script element without changing the parsed values.
export function safeJsonLd(value) {
  return JSON.stringify(value)
    .replace(/</g, '\\u003c')
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029')
}
