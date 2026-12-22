/* Harness UI · 图标表 v0.2（2026-12-13）
   造型取自 Lucide（https://lucide.dev，ISC 许可），由 build_icons.mjs 生成，不手改。
   规格：viewBox 24×24，圆头圆角。每个图标两层：上面是线，下面是一层淡色填充，只填闭合的形状。
   线的颜色跟随文字（currentColor）。填充层的颜色和浓度由两个变量管：--icon-tint（默认和线同色）、--icon-fill（默认 .14）。
   线宽随显示尺寸调，让屏幕上的线都在 1.3px 上下。
   用法：HIcons.svg('gear', 16) 得到 SVG 字符串；HIcons.mount(根节点) 把 <i class="h-i" data-i="gear"></i> 换成图标。 */
(function (root) {
  'use strict';
  const I = {
    "mic": { zh: "麦克风", src: "lucide/mic", d: "<path d=\"M12 19v3\"/><path d=\"M19 10v2a7 7 0 0 1-14 0v-2\"/><rect x=\"9\" y=\"2\" width=\"6\" height=\"13\" rx=\"3\"/>", f: "<rect x=\"9\" y=\"2\" width=\"6\" height=\"13\" rx=\"3\"/>" },
    "up": { zh: "发送", src: "lucide/arrow-up", d: "<path d=\"m5 12 7-7 7 7\"/><path d=\"M12 19V5\"/>" },
    "ok": { zh: "勾", src: "lucide/check", d: "<path d=\"M20 6 9 17l-5-5\"/>" },
    "x": { zh: "关闭", src: "lucide/x", d: "<path d=\"M18 6 6 18\"/><path d=\"m6 6 12 12\"/>" },
    "back": { zh: "向左", src: "lucide/chevron-left", d: "<path d=\"m15 18-6-6 6-6\"/>" },
    "chev": { zh: "向右", src: "lucide/chevron-right", d: "<path d=\"m9 18 6-6-6-6\"/>" },
    "plus": { zh: "新建", src: "lucide/plus", d: "<path d=\"M5 12h14\"/><path d=\"M12 5v14\"/>" },
    "compose": { zh: "写", src: "lucide/square-pen", d: "<path d=\"M12 3H5a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7\"/><path d=\"M18.375 2.625a1 1 0 0 1 3 3l-9.013 9.014a2 2 0 0 1-.853.505l-2.873.84a.5.5 0 0 1-.62-.62l.84-2.873a2 2 0 0 1 .506-.852z\"/>", f: "<path d=\"M18.375 2.625a1 1 0 0 1 3 3l-9.013 9.014a2 2 0 0 1 -0.853 0.505l-2.873 0.84a0.5 0.5 0 0 1 -0.62 -0.62l0.84 -2.873a2 2 0 0 1 0.506 -0.852z\"/>" },
    "list": { zh: "列表", src: "lucide/text-align-start", d: "<path d=\"M21 5H3\"/><path d=\"M15 12H3\"/><path d=\"M17 19H3\"/>" },
    "search": { zh: "搜索", src: "lucide/search", d: "<path d=\"m21 21-4.34-4.34\"/><circle cx=\"11\" cy=\"11\" r=\"8\"/>", f: "<circle cx=\"11\" cy=\"11\" r=\"8\"/>" },
    "clock": { zh: "时间", src: "lucide/clock", d: "<circle cx=\"12\" cy=\"12\" r=\"10\"/><path d=\"M12 6v6l4 2\"/>", f: "<circle cx=\"12\" cy=\"12\" r=\"10\"/>" },
    "chat": { zh: "对话", src: "lucide/message-square", d: "<path d=\"M22 17a2 2 0 0 1-2 2H6.828a2 2 0 0 0-1.414.586l-2.202 2.202A.71.71 0 0 1 2 21.286V5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2z\"/>", f: "<path d=\"M22 17a2 2 0 0 1 -2 2H6.828a2 2 0 0 0 -1.414 0.586l-2.202 2.202A0.71 0.71 0 0 1 2 21.286V5a2 2 0 0 1 2 -2h16a2 2 0 0 1 2 2z\"/>" },
    "mem": { zh: "记忆", src: "lucide/brain", d: "<path d=\"M12 18V5\"/><path d=\"M15 13a4.17 4.17 0 0 1-3-4 4.17 4.17 0 0 1-3 4\"/><path d=\"M17.598 6.5A3 3 0 1 0 12 5a3 3 0 1 0-5.598 1.5\"/><path d=\"M17.997 5.125a4 4 0 0 1 2.526 5.77\"/><path d=\"M18 18a4 4 0 0 0 2-7.464\"/><path d=\"M19.967 17.483A4 4 0 1 1 12 18a4 4 0 1 1-7.967-.517\"/><path d=\"M6 18a4 4 0 0 1-2-7.464\"/><path d=\"M6.003 5.125a4 4 0 0 0-2.526 5.77\"/>" },
    "me": { zh: "人", src: "lucide/user-round", d: "<circle cx=\"12\" cy=\"8\" r=\"5\"/><path d=\"M20 21a8 8 0 0 0-16 0\"/>", f: "<circle cx=\"12\" cy=\"8\" r=\"5\"/>" },
    "gear": { zh: "设置", src: "lucide/settings", d: "<path d=\"M9.671 4.136a2.34 2.34 0 0 1 4.659 0 2.34 2.34 0 0 0 3.319 1.915 2.34 2.34 0 0 1 2.33 4.033 2.34 2.34 0 0 0 0 3.831 2.34 2.34 0 0 1-2.33 4.033 2.34 2.34 0 0 0-3.319 1.915 2.34 2.34 0 0 1-4.659 0 2.34 2.34 0 0 0-3.32-1.915 2.34 2.34 0 0 1-2.33-4.033 2.34 2.34 0 0 0 0-3.831A2.34 2.34 0 0 1 6.35 6.051a2.34 2.34 0 0 0 3.319-1.915\"/><circle cx=\"12\" cy=\"12\" r=\"3\"/>", f: "<path d=\"M9.671 4.136a2.34 2.34 0 0 1 4.659 0a2.34 2.34 0 0 0 3.319 1.915a2.34 2.34 0 0 1 2.33 4.033a2.34 2.34 0 0 0 0 3.831a2.34 2.34 0 0 1 -2.33 4.033a2.34 2.34 0 0 0 -3.319 1.915a2.34 2.34 0 0 1 -4.659 0a2.34 2.34 0 0 0 -3.32 -1.915a2.34 2.34 0 0 1 -2.33 -4.033a2.34 2.34 0 0 0 0 -3.831A2.34 2.34 0 0 1 6.35 6.051a2.34 2.34 0 0 0 3.319 -1.915\"/><circle cx=\"12\" cy=\"12\" r=\"3\"/>" },
    "bell": { zh: "提醒", src: "lucide/bell", d: "<path d=\"M10.268 21a2 2 0 0 0 3.464 0\"/><path d=\"M3.262 15.326A1 1 0 0 0 4 17h16a1 1 0 0 0 .74-1.673C19.41 13.956 18 12.499 18 8A6 6 0 0 0 6 8c0 4.499-1.411 5.956-2.738 7.326\"/>", f: "<path d=\"M3.262 15.326A1 1 0 0 0 4 17h16a1 1 0 0 0 0.74 -1.673C19.41 13.956 18 12.499 18 8A6 6 0 0 0 6 8c0 4.499 -1.411 5.956 -2.738 7.326\"/>" },
    "swap": { zh: "切换", src: "lucide/arrow-left-right", d: "<path d=\"M8 3 4 7l4 4\"/><path d=\"M4 7h16\"/><path d=\"m16 21 4-4-4-4\"/><path d=\"M20 17H4\"/>" },
    "copy": { zh: "复制", src: "lucide/copy", d: "<rect width=\"14\" height=\"14\" x=\"8\" y=\"8\" rx=\"2\" ry=\"2\"/><path d=\"M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2\"/>", f: "<rect width=\"14\" height=\"14\" x=\"8\" y=\"8\" rx=\"2\" ry=\"2\"/>" },
    "quote": { zh: "引用", src: "lucide/quote", d: "<path d=\"M16 3a2 2 0 0 0-2 2v6a2 2 0 0 0 2 2 1 1 0 0 1 1 1v1a2 2 0 0 1-2 2 1 1 0 0 0-1 1v2a1 1 0 0 0 1 1 6 6 0 0 0 6-6V5a2 2 0 0 0-2-2z\"/><path d=\"M5 3a2 2 0 0 0-2 2v6a2 2 0 0 0 2 2 1 1 0 0 1 1 1v1a2 2 0 0 1-2 2 1 1 0 0 0-1 1v2a1 1 0 0 0 1 1 6 6 0 0 0 6-6V5a2 2 0 0 0-2-2z\"/>" },
    "share": { zh: "分享", src: "lucide/share", d: "<path d=\"M12 2v13\"/><path d=\"m16 6-4-4-4 4\"/><path d=\"M4 12v8a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-8\"/>" },
    "redo": { zh: "重做", src: "lucide/redo-2", d: "<path d=\"m15 14 5-5-5-5\"/><path d=\"M20 9H9.5A5.5 5.5 0 0 0 4 14.5A5.5 5.5 0 0 0 9.5 20H13\"/>" },
    "keep": { zh: "收纳", src: "lucide/archive", d: "<rect width=\"20\" height=\"5\" x=\"2\" y=\"3\" rx=\"1\"/><path d=\"M4 8v11a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8\"/><path d=\"M10 12h4\"/>", f: "<rect width=\"20\" height=\"5\" x=\"2\" y=\"3\" rx=\"1\"/>" },
    "trash": { zh: "删除", src: "lucide/trash-2", d: "<path d=\"M10 11v6\"/><path d=\"M14 11v6\"/><path d=\"M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6\"/><path d=\"M3 6h18\"/><path d=\"M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2\"/>" },
    "photo": { zh: "图片", src: "lucide/image", d: "<rect width=\"18\" height=\"18\" x=\"3\" y=\"3\" rx=\"2\" ry=\"2\"/><circle cx=\"9\" cy=\"9\" r=\"2\"/><path d=\"m21 15-3.086-3.086a2 2 0 0 0-2.828 0L6 21\"/>", f: "<rect width=\"18\" height=\"18\" x=\"3\" y=\"3\" rx=\"2\" ry=\"2\"/><circle cx=\"9\" cy=\"9\" r=\"2\"/>" },
    "file": { zh: "文档", src: "lucide/file-text", d: "<path d=\"M6 22a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h8a2.4 2.4 0 0 1 1.704.706l3.588 3.588A2.4 2.4 0 0 1 20 8v12a2 2 0 0 1-2 2z\"/><path d=\"M14 2v5a1 1 0 0 0 1 1h5\"/><path d=\"M10 9H8\"/><path d=\"M16 13H8\"/><path d=\"M16 17H8\"/>", f: "<path d=\"M6 22a2 2 0 0 1 -2 -2V4a2 2 0 0 1 2 -2h8a2.4 2.4 0 0 1 1.704 0.706l3.588 3.588A2.4 2.4 0 0 1 20 8v12a2 2 0 0 1 -2 2z\"/>" },
    "cal": { zh: "日历", src: "lucide/calendar", d: "<path d=\"M8 2v4\"/><path d=\"M16 2v4\"/><rect width=\"18\" height=\"18\" x=\"3\" y=\"4\" rx=\"2\"/><path d=\"M3 10h18\"/>", f: "<rect width=\"18\" height=\"18\" x=\"3\" y=\"4\" rx=\"2\"/>" },
    "down": { zh: "下载", src: "lucide/download", d: "<path d=\"M12 15V3\"/><path d=\"M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4\"/><path d=\"m7 10 5 5 5-5\"/>" },
    "edit": { zh: "编辑", src: "lucide/pencil", d: "<path d=\"M21.174 6.812a1 1 0 0 0-3.986-3.987L3.842 16.174a2 2 0 0 0-.5.83l-1.321 4.352a.5.5 0 0 0 .623.622l4.353-1.32a2 2 0 0 0 .83-.497z\"/><path d=\"m15 5 4 4\"/>", f: "<path d=\"M21.174 6.812a1 1 0 0 0 -3.986 -3.987L3.842 16.174a2 2 0 0 0 -0.5 0.83l-1.321 4.352a0.5 0.5 0 0 0 0.623 0.622l4.353 -1.32a2 2 0 0 0 0.83 -0.497z\"/>" },
    "eye": { zh: "查看", src: "lucide/eye", d: "<path d=\"M2.062 12.348a1 1 0 0 1 0-.696 10.75 10.75 0 0 1 19.876 0 1 1 0 0 1 0 .696 10.75 10.75 0 0 1-19.876 0\"/><circle cx=\"12\" cy=\"12\" r=\"3\"/>", f: "<path d=\"M2.062 12.348a1 1 0 0 1 0 -0.696a10.75 10.75 0 0 1 19.876 0a1 1 0 0 1 0 0.696a10.75 10.75 0 0 1 -19.876 0\"/><circle cx=\"12\" cy=\"12\" r=\"3\"/>" },
    "phone": { zh: "手机", src: "lucide/smartphone", d: "<rect width=\"14\" height=\"20\" x=\"5\" y=\"2\" rx=\"2\" ry=\"2\"/><path d=\"M12 18h.01\"/>", f: "<rect width=\"14\" height=\"20\" x=\"5\" y=\"2\" rx=\"2\" ry=\"2\"/><path d=\"M12 18h0.01\"/>" },
    "mail": { zh: "邮件", src: "lucide/mail", d: "<path d=\"m22 7-8.991 5.727a2 2 0 0 1-2.009 0L2 7\"/><rect x=\"2\" y=\"4\" width=\"20\" height=\"16\" rx=\"2\"/>", f: "<rect x=\"2\" y=\"4\" width=\"20\" height=\"16\" rx=\"2\"/>" },
    "lock": { zh: "锁", src: "lucide/lock", d: "<rect width=\"18\" height=\"11\" x=\"3\" y=\"11\" rx=\"2\" ry=\"2\"/><path d=\"M7 11V7a5 5 0 0 1 10 0v4\"/>", f: "<rect width=\"18\" height=\"11\" x=\"3\" y=\"11\" rx=\"2\" ry=\"2\"/>" },
    "sync": { zh: "同步", src: "lucide/refresh-cw", d: "<path d=\"M3 12a9 9 0 0 1 9-9 9.75 9.75 0 0 1 6.74 2.74L21 8\"/><path d=\"M21 3v5h-5\"/><path d=\"M21 12a9 9 0 0 1-9 9 9.75 9.75 0 0 1-6.74-2.74L3 16\"/><path d=\"M8 16H3v5\"/>" },
    "book": { zh: "书", src: "lucide/book-open", d: "<path d=\"M12 7v14\"/><path d=\"M3 18a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1h5a4 4 0 0 1 4 4 4 4 0 0 1 4-4h5a1 1 0 0 1 1 1v13a1 1 0 0 1-1 1h-6a3 3 0 0 0-3 3 3 3 0 0 0-3-3z\"/>", f: "<path d=\"M3 18a1 1 0 0 1 -1 -1V4a1 1 0 0 1 1 -1h5a4 4 0 0 1 4 4a4 4 0 0 1 4 -4h5a1 1 0 0 1 1 1v13a1 1 0 0 1 -1 1h-6a3 3 0 0 0 -3 3a3 3 0 0 0 -3 -3z\"/>" },
    "info": { zh: "信息", src: "lucide/info", d: "<circle cx=\"12\" cy=\"12\" r=\"10\"/><path d=\"M12 16v-4\"/><path d=\"M12 8h.01\"/>", f: "<circle cx=\"12\" cy=\"12\" r=\"10\"/><path d=\"M12 8h0.01\"/>" },
    "help": { zh: "帮助", src: "lucide/circle-question-mark", d: "<circle cx=\"12\" cy=\"12\" r=\"10\"/><path d=\"M9.09 9a3 3 0 0 1 5.83 1c0 2-3 3-3 3\"/><path d=\"M12 17h.01\"/>", f: "<circle cx=\"12\" cy=\"12\" r=\"10\"/><path d=\"M12 17h0.01\"/>" },
    "spark": { zh: "灵感", src: "lucide/sparkles", d: "<path d=\"M11.017 2.814a1 1 0 0 1 1.966 0l1.051 5.558a2 2 0 0 0 1.594 1.594l5.558 1.051a1 1 0 0 1 0 1.966l-5.558 1.051a2 2 0 0 0-1.594 1.594l-1.051 5.558a1 1 0 0 1-1.966 0l-1.051-5.558a2 2 0 0 0-1.594-1.594l-5.558-1.051a1 1 0 0 1 0-1.966l5.558-1.051a2 2 0 0 0 1.594-1.594z\"/><path d=\"M20 2v4\"/><path d=\"M22 4h-4\"/><circle cx=\"4\" cy=\"20\" r=\"2\"/>", f: "<path d=\"M11.017 2.814a1 1 0 0 1 1.966 0l1.051 5.558a2 2 0 0 0 1.594 1.594l5.558 1.051a1 1 0 0 1 0 1.966l-5.558 1.051a2 2 0 0 0 -1.594 1.594l-1.051 5.558a1 1 0 0 1 -1.966 0l-1.051 -5.558a2 2 0 0 0 -1.594 -1.594l-5.558 -1.051a1 1 0 0 1 0 -1.966l5.558 -1.051a2 2 0 0 0 1.594 -1.594z\"/><circle cx=\"4\" cy=\"20\" r=\"2\"/>" },
    "out": { zh: "退出", src: "lucide/log-out", d: "<path d=\"m16 17 5-5-5-5\"/><path d=\"M21 12H9\"/><path d=\"M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4\"/>" },
    "more": { zh: "更多", src: "lucide/ellipsis", d: "<circle cx=\"12\" cy=\"12\" r=\"1\"/><circle cx=\"19\" cy=\"12\" r=\"1\"/><circle cx=\"5\" cy=\"12\" r=\"1\"/>" },
    "inbox": { zh: "收件箱", src: "lucide/inbox", d: "<polyline points=\"22 12 16 12 14 15 10 15 8 12 2 12\"/><path d=\"M5.45 5.11 2 12v6a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2v-6l-3.45-6.89A2 2 0 0 0 16.76 4H7.24a2 2 0 0 0-1.79 1.11z\"/>", f: "<path d=\"M5.45 5.11L2 12v6a2 2 0 0 0 2 2h16a2 2 0 0 0 2 -2v-6l-3.45 -6.89A2 2 0 0 0 16.76 4H7.24a2 2 0 0 0 -1.79 1.11z\"/>" },
    "link": { zh: "链接", src: "lucide/link", d: "<path d=\"M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71\"/><path d=\"M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71\"/>" },
    "zin": { zh: "放大", src: "lucide/zoom-in", d: "<circle cx=\"11\" cy=\"11\" r=\"8\"/><line x1=\"21\" x2=\"16.65\" y1=\"21\" y2=\"16.65\"/><line x1=\"11\" x2=\"11\" y1=\"8\" y2=\"14\"/><line x1=\"8\" x2=\"14\" y1=\"11\" y2=\"11\"/>", f: "<circle cx=\"11\" cy=\"11\" r=\"8\"/>" },
    "zout": { zh: "缩小", src: "lucide/zoom-out", d: "<circle cx=\"11\" cy=\"11\" r=\"8\"/><line x1=\"21\" x2=\"16.65\" y1=\"21\" y2=\"16.65\"/><line x1=\"8\" x2=\"14\" y1=\"11\" y2=\"11\"/>", f: "<circle cx=\"11\" cy=\"11\" r=\"8\"/>" },
    "moon": { zh: "暗夜", src: "lucide/moon", d: "<path d=\"M20.985 12.486a9 9 0 1 1-9.473-9.472c.405-.022.617.46.402.803a6 6 0 0 0 8.268 8.268c.344-.215.825-.004.803.401\"/>", f: "<path d=\"M20.985 12.486a9 9 0 1 1 -9.473 -9.472c0.405 -0.022 0.617 0.46 0.402 0.803a6 6 0 0 0 8.268 8.268c0.344 -0.215 0.825 -0.004 0.803 0.401\"/>" },
    "chev-d": { zh: "向下", src: "lucide/chevron-down", d: "<path d=\"m6 9 6 6 6-6\"/>" },
    "chev-u": { zh: "向上", src: "lucide/chevron-up", d: "<path d=\"m18 15-6-6-6 6\"/>" },
    "arrow-l": { zh: "返回", src: "lucide/arrow-left", d: "<path d=\"m12 19-7-7 7-7\"/><path d=\"M19 12H5\"/>" },
    "arrow-r": { zh: "前往", src: "lucide/arrow-right", d: "<path d=\"M5 12h14\"/><path d=\"m12 5 7 7-7 7\"/>" },
    "arrow-ur": { zh: "跳出", src: "lucide/arrow-up-right", d: "<path d=\"M7 7h10v10\"/><path d=\"M7 17 17 7\"/>" },
    "expand": { zh: "展开全屏", src: "lucide/maximize-2", d: "<path d=\"M15 3h6v6\"/><path d=\"m21 3-7 7\"/><path d=\"m3 21 7-7\"/><path d=\"M9 21H3v-6\"/>" },
    "filter": { zh: "筛选", src: "lucide/list-filter", d: "<path d=\"M2 5h20\"/><path d=\"M6 12h12\"/><path d=\"M9 19h6\"/>" },
    "sliders": { zh: "调节", src: "lucide/sliders-horizontal", d: "<path d=\"M10 5H3\"/><path d=\"M12 19H3\"/><path d=\"M14 3v4\"/><path d=\"M16 17v4\"/><path d=\"M21 12h-9\"/><path d=\"M21 19h-5\"/><path d=\"M21 5h-7\"/><path d=\"M8 10v4\"/><path d=\"M8 12H3\"/>" },
    "grip": { zh: "拖拽", src: "lucide/grip-vertical", d: "<circle cx=\"9\" cy=\"12\" r=\"1\"/><circle cx=\"9\" cy=\"5\" r=\"1\"/><circle cx=\"9\" cy=\"19\" r=\"1\"/><circle cx=\"15\" cy=\"12\" r=\"1\"/><circle cx=\"15\" cy=\"5\" r=\"1\"/><circle cx=\"15\" cy=\"19\" r=\"1\"/>" },
    "pin": { zh: "钉住", src: "lucide/pin", d: "<path d=\"M12 17v5\"/><path d=\"M9 10.76a2 2 0 0 1-1.11 1.79l-1.78.9A2 2 0 0 0 5 15.24V16a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-.76a2 2 0 0 0-1.11-1.79l-1.78-.9A2 2 0 0 1 15 10.76V7a1 1 0 0 1 1-1 2 2 0 0 0 0-4H8a2 2 0 0 0 0 4 1 1 0 0 1 1 1z\"/>", f: "<path d=\"M9 10.76a2 2 0 0 1 -1.11 1.79l-1.78 0.9A2 2 0 0 0 5 15.24V16a1 1 0 0 0 1 1h12a1 1 0 0 0 1 -1v-0.76a2 2 0 0 0 -1.11 -1.79l-1.78 -0.9A2 2 0 0 1 15 10.76V7a1 1 0 0 1 1 -1a2 2 0 0 0 0 -4H8a2 2 0 0 0 0 4a1 1 0 0 1 1 1z\"/>" },
    "pack": { zh: "行囊", src: "lucide/backpack", d: "<path d=\"M4 10a4 4 0 0 1 4-4h8a4 4 0 0 1 4 4v10a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2z\"/><path d=\"M8 10h8\"/><path d=\"M8 18h8\"/><path d=\"M8 22v-6a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v6\"/><path d=\"M9 6V4a2 2 0 0 1 2-2h2a2 2 0 0 1 2 2v2\"/>", f: "<path d=\"M4 10a4 4 0 0 1 4 -4h8a4 4 0 0 1 4 4v10a2 2 0 0 1 -2 2H6a2 2 0 0 1 -2 -2z\"/>" },
    "tag": { zh: "标签", src: "lucide/tag", d: "<path d=\"M12.586 2.586A2 2 0 0 0 11.172 2H4a2 2 0 0 0-2 2v7.172a2 2 0 0 0 .586 1.414l8.704 8.704a2.426 2.426 0 0 0 3.42 0l6.58-6.58a2.426 2.426 0 0 0 0-3.42z\"/><circle cx=\"7.5\" cy=\"7.5\" r=\".5\" fill=\"currentColor\"/>", f: "<path d=\"M12.586 2.586A2 2 0 0 0 11.172 2H4a2 2 0 0 0 -2 2v7.172a2 2 0 0 0 0.586 1.414l8.704 8.704a2.426 2.426 0 0 0 3.42 0l6.58 -6.58a2.426 2.426 0 0 0 0 -3.42z\"/><circle cx=\"7.5\" cy=\"7.5\" r=\".5\" fill=\"currentColor\"/>" },
    "alert": { zh: "告警", src: "lucide/triangle-alert", d: "<path d=\"m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3\"/><path d=\"M12 9v4\"/><path d=\"M12 17h.01\"/>", f: "<path d=\"M21.73 18l-8 -14a2 2 0 0 0 -3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73 -3\"/><path d=\"M12 17h0.01\"/>" },
    "ok-c": { zh: "完成", src: "lucide/circle-check", d: "<circle cx=\"12\" cy=\"12\" r=\"10\"/><path d=\"m9 12 2 2 4-4\"/>", f: "<circle cx=\"12\" cy=\"12\" r=\"10\"/>" },
    "x-c": { zh: "失败", src: "lucide/circle-x", d: "<circle cx=\"12\" cy=\"12\" r=\"10\"/><path d=\"m15 9-6 6\"/><path d=\"m9 9 6 6\"/>", f: "<circle cx=\"12\" cy=\"12\" r=\"10\"/>" },
    "bolt": { zh: "快捷", src: "lucide/zap", d: "<path d=\"M4 14a1 1 0 0 1-.78-1.63l9.9-10.2a.5.5 0 0 1 .86.46l-1.92 6.02A1 1 0 0 0 13 10h7a1 1 0 0 1 .78 1.63l-9.9 10.2a.5.5 0 0 1-.86-.46l1.92-6.02A1 1 0 0 0 11 14z\"/>", f: "<path d=\"M4 14a1 1 0 0 1 -0.78 -1.63l9.9 -10.2a0.5 0.5 0 0 1 0.86 0.46l-1.92 6.02A1 1 0 0 0 13 10h7a1 1 0 0 1 0.78 1.63l-9.9 10.2a0.5 0.5 0 0 1 -0.86 -0.46l1.92 -6.02A1 1 0 0 0 11 14z\"/>" },
    "pulse": { zh: "健康", src: "lucide/activity", d: "<path d=\"M22 12h-2.48a2 2 0 0 0-1.93 1.46l-2.35 8.36a.25.25 0 0 1-.48 0L9.24 2.18a.25.25 0 0 0-.48 0l-2.35 8.36A2 2 0 0 1 4.49 12H2\"/>" },
    "board": { zh: "看板", src: "lucide/columns-3", d: "<rect width=\"18\" height=\"18\" x=\"3\" y=\"3\" rx=\"2\"/><path d=\"M9 3v18\"/><path d=\"M15 3v18\"/>", f: "<rect width=\"18\" height=\"18\" x=\"3\" y=\"3\" rx=\"2\"/>" },
    "users": { zh: "角色", src: "lucide/users-round", d: "<path d=\"M18 21a8 8 0 0 0-16 0\"/><circle cx=\"10\" cy=\"8\" r=\"5\"/><path d=\"M22 20c0-3.37-2-6.5-4-8a5 5 0 0 0-.45-8.3\"/>", f: "<circle cx=\"10\" cy=\"8\" r=\"5\"/>" },
    "term": { zh: "终端", src: "lucide/square-terminal", d: "<path d=\"m7 11 2-2-2-2\"/><path d=\"M11 13h4\"/><rect width=\"18\" height=\"18\" x=\"3\" y=\"3\" rx=\"2\" ry=\"2\"/>", f: "<rect width=\"18\" height=\"18\" x=\"3\" y=\"3\" rx=\"2\" ry=\"2\"/>" },
    "at": { zh: "提及", src: "lucide/at-sign", d: "<circle cx=\"12\" cy=\"12\" r=\"4\"/><path d=\"M16 8v5a3 3 0 0 0 6 0v-1a10 10 0 1 0-4 8\"/>" },
    "hash": { zh: "频道", src: "lucide/hash", d: "<line x1=\"4\" x2=\"20\" y1=\"9\" y2=\"9\"/><line x1=\"4\" x2=\"20\" y1=\"15\" y2=\"15\"/><line x1=\"10\" x2=\"8\" y1=\"3\" y2=\"21\"/><line x1=\"16\" x2=\"14\" y1=\"3\" y2=\"21\"/>" },
    "bear": { zh: "小熊", src: "lucide/paw-print", d: "<circle cx=\"11\" cy=\"4\" r=\"2\"/><circle cx=\"18\" cy=\"8\" r=\"2\"/><circle cx=\"20\" cy=\"16\" r=\"2\"/><path d=\"M9 10a5 5 0 0 1 5 5v3.5a3.5 3.5 0 0 1-6.84 1.045Q6.52 17.48 4.46 16.84A3.5 3.5 0 0 1 5.5 10Z\"/>", f: "<circle cx=\"11\" cy=\"4\" r=\"2\"/><circle cx=\"18\" cy=\"8\" r=\"2\"/><circle cx=\"20\" cy=\"16\" r=\"2\"/><path d=\"M9 10a5 5 0 0 1 5 5v3.5a3.5 3.5 0 0 1 -6.84 1.045Q6.52 17.48 4.46 16.84A3.5 3.5 0 0 1 5.5 10z\"/>" },
    "history": { zh: "记录", src: "lucide/history", d: "<path d=\"M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8\"/><path d=\"M3 3v5h5\"/><path d=\"M12 7v5l4 2\"/>" },
  };
  // 尺寸 → 线宽
  const SW = { 12: 2.2, 14: 2.1, 15: 2, 16: 1.9, 18: 1.8, 20: 1.75, 22: 1.7, 24: 1.7 };
  const sw = (n) => SW[n] || (n <= 13 ? 2.2 : n >= 22 ? 1.7 : 1.9);
  const svg = (name, size = 16, cls = '') => {
    const it = I[name]; if (!it) return '';
    const fill = it.f ? `<g class="h-i__f" stroke="none" style="fill:var(--icon-tint,currentColor);opacity:var(--icon-fill,.14)">${it.f}</g>` : '';
    return `<svg class="h-i${cls ? ' ' + cls : ''}" viewBox="0 0 24 24" width="${size}" height="${size}" fill="none" stroke="currentColor" stroke-width="${sw(size)}" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${fill}${it.d}</svg>`;
  };
  // 把占位换成图标：<i class="h-i" data-i="gear" data-s="18"></i>
  const mount = (scope) => {
    (scope || document).querySelectorAll('i[data-i]').forEach((el) => {
      const s = parseInt(el.getAttribute('data-s') || '16', 10);
      const extra = [...el.classList].filter((c) => c !== 'h-i').join(' ');
      el.outerHTML = svg(el.getAttribute('data-i'), s, extra);
    });
  };
  root.HIcons = { all: I, svg, mount, strokeFor: sw };
})(typeof window !== 'undefined' ? window : globalThis);
