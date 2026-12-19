// One Silk Ribbon 的后台配置：品牌、商品系列、网站图片位置、订阅来源和邮件模板。
// 纯数据，不能放函数——它要从服务端 layout 传给浏览器端组件。
import { COLLECTIONS } from '@/lib/collections'

export const siteConfig = {
  brand: 'One Silk Ribbon',
  tagline: 'Handcrafted Mulberry Silk',
  // 预览/测试环境用 NEXT_PUBLIC_SITE_URL，避免后台邮件和链接指到生产
  siteUrl: process.env.NEXT_PUBLIC_SITE_URL || 'https://onesilkribbon.com',
  ownerEmail: 'song@onesilkribbon.com',

  // 商品系列：value 是数据库 products.collection 存的值，不能改；label 只影响后台显示
  collections: COLLECTIONS.map(({ slug, label }) => ({ value: slug, label })),

  // 网站图片位置。key 是前台读取 site_images 用的键，不能改
  imageSlots: [
    {
      label: '首页主视觉（Hero）',
      desc: '首页首屏主视觉，按设备画幅分别配图。平板与手机不单独上传时自动沿用桌面端主图；全部清空则恢复系统默认图',
      previewHref: '/',
      keys: [
        { key: 'home_hero_desktop', label: '桌面端主图（建议 2400×1350px 以上横版高清原图，避免方形小图）', aspect: '16 / 9' },
        { key: 'home_hero_tablet',  label: '平板端图 · 选填（建议 1440×1080px，4:3）', aspect: '4 / 3' },
        { key: 'home_hero_mobile',  label: '手机端竖图 · 选填（建议 900×1600px，竖向）', aspect: '3 / 4' },
      ],
    },
    {
      label: '导航菜单配图',
      desc: '顶部导航栏展开 Shop 下拉菜单时右侧展示的配图，未上传时显示系统默认图',
      previewHref: '/',
      keys: [
        { key: 'nav_mega', label: 'Shop 下拉菜单配图（建议 800×1000px，竖向）', aspect: '4 / 5' },
      ],
    },
    {
      label: '系列展示图',
      desc: '同步用于首页系列入口、全系列页（/collections）及丝带总览页（/collections/silk-ribbons）；未上传时自动使用该系列首件商品主图',
      previewHref: '/collections',
      keys: COLLECTIONS.map(collection => ({
        key: `home_col_${collection.slug}`,
        label: collection.name,
        aspect: '4 / 3',
        previewHref: `/collections/${collection.slug}`,
      })),
    },
    {
      label: '首页品牌故事图',
      desc: '首页 "Our story" 区块左侧的图片，建议 800×900px，竖向构图；未上传时沿用手工磨边系列图',
      previewHref: '/',
      keys: [{ key: 'home_story', label: '品牌故事图', aspect: '4 / 5' }],
    },
    {
      label: '系列页顶部封面图',
      desc: '每个系列页顶部的大图，同时用于社交分享卡片（OG），建议 1600×900px 以上横向构图；未上传时使用该系列首件商品主图',
      previewHref: '/collections',
      keys: COLLECTIONS.map(collection => ({
        key: `hero_${collection.slug}`,
        label: collection.name,
        aspect: '16 / 9',
        previewHref: `/collections/${collection.slug}`,
      })),
    },
    {
      label: 'About 页图片',
      desc: 'About（品牌故事）页面各区块的图片',
      previewHref: '/about',
      keys: [
        { key: 'about_hero',    label: 'Hero 背景大图（建议 1920×1200px，横向）', aspect: '16 / 9' },
        { key: 'about_main',    label: 'Where it began 配图（建议 800×1000px，竖向）', aspect: '4 / 5' },
        { key: 'about_craft',   label: '工艺展示横幅图（建议 1600×686px，横向）', aspect: '21 / 9' },
        { key: 'about_colour',  label: 'A World of Colour 配图（建议 1000×800px）', aspect: '5 / 4' },
        { key: 'about_wedding', label: 'Made For · Weddings 配图（建议 800×600px）', aspect: '4 / 3' },
        { key: 'about_gifting', label: 'Made For · Gifting 配图（建议 800×600px）', aspect: '4 / 3' },
        { key: 'about_making',  label: 'Made For · Making 配图（建议 800×600px）', aspect: '4 / 3' },
      ],
    },
  ],

  journalCategories: ['Guide', 'Behind the Scenes', 'Inspiration', 'News', 'Care & Tips'],

  subscriberSources: [
    { value: 'welcome_popup',   label: '欢迎弹窗' },
    { value: 'home_newsletter', label: '首页订阅区块' },
  ],

  // 手动发邮件的模板。{姓名} {订单号} {快递单号} {快递公司} 从订单/客户页点"发邮件"时会自动填好；
  // 发送前如果还有没替换的 {…}，会提醒你。
  // （原来的"发货通知"模板去掉了——标记发货时系统已经自动发送发货邮件，手动再发一封会重复）
  emailTemplates: [
    {
      label: '订单跟进',
      subject: 'Following Up — Your Order {订单号}',
      body: `Dear {姓名},

I wanted to personally follow up on your recent order ({订单号}).

{在这里写内容}

Thank you for your support.

Warm regards,
Song
One Silk Ribbon`,
    },
    {
      label: '致歉 + 优惠码',
      subject: 'Our Apologies — Your Order {订单号}',
      body: `Dear {姓名},

I'm so sorry about {在这里写原因}.

As a token of apology, please enjoy {折扣} off your next order with code: {优惠码}

Thank you for your patience.

Warm regards,
Song
One Silk Ribbon`,
    },
    {
      label: '感谢邮件',
      subject: 'Thank You for Your Order — One Silk Ribbon',
      body: `Dear {姓名},

Thank you so much for your order — it truly means the world to us.

Every ribbon is handcrafted with care, and we hope it brings a touch of beauty to whatever occasion you have in mind.

If you have any questions or need anything at all, please don't hesitate to reach out.

With warmth,
Song
One Silk Ribbon`,
    },
  ],
}
