/**
 * Wallpaper Curator — Web Client half.
 *
 * A compact ambient bar in `conversation.composer.dock`; expanding "Gallery"
 * reveals the current picture, interval controls, and the thumbnail library.
 * All data and actions go through the plugin's same-origin Host routes. Copy
 * is registered in the Client locale service (zh + en, English fallback).
 */
window.__ModuleLoader__.load({
  id: 'dsh-wallpaper-curator',
  factory(require) {
    const React = require('react');
    const h = React.createElement;
    const API = '/wallpaper-curator/api';
    const NS = 'wallpaper-curator';
    const PRESETS = [10, 15, 30, 60];
    const PHOTO_ACCEPT_RE = /\.(jpe?g|png|webp|bmp|tiff?)$/i;
    const PHOTO_MAX = 20;
    const PHOTO_MAX_BYTES = 120 * 1024 * 1024;
    const clamp01 = (value) => Math.max(0, Math.min(1, value));
    const pathKey = (value) => String(value || '').replaceAll('\\', '/').toLowerCase();

    const ZH = {
      'app.aria': '壁纸策展',
      'app.title': '壁纸策展',
      'status.running': '运行中',
      'status.check': '任务需检查',
      'status.paused': '已暂停',
      'status.notEnabled': '尚未启用',
      'status.unknown': '状态未知',
      'summary.every': '每 {minutes} 分钟',
      'summary.intervalUnknown': '间隔未知',
      'summary.unknownShort': '请重试读取当前状态',
      'summary.noCurrent': '未读取到当前壁纸',
      'summary.outsideLibrary': '图库外：{name}',
      'summary.current': '{index} · {name}',
      'action.previous': '上一张壁纸',
      'action.next': '下一张壁纸',
      'action.pause': '暂停轮播',
      'action.resume': '继续轮播',
      'action.enable': '启用轮播',
      'action.retry': '重试',
      'action.busy': '处理中…',
      'action.gallery': '图库',
      'action.collapse': '收起',
      'action.refresh': '刷新',
      'action.refreshing': '刷新中…',
      'action.apply': '应用',
      'action.dismiss': '关闭提示',
      'busy.next': '正在切换到下一张…',
      'busy.previous': '正在切换到上一张…',
      'busy.select': '正在应用所选壁纸…',
      'busy.interval': '正在更新轮换间隔…',
      'busy.pause': '正在暂停自动轮换…',
      'busy.resume': '正在启用或继续自动轮换…',
      'busy.refresh': '正在刷新壁纸状态…',
      'busy.import': '正在处理照片并加入轮播…',
      'import.hint': '也可以在对话里把照片交给 AI 并说「加入壁纸轮播」；AI 会调用同一套分析、确认和导入流程。',
      'photos.title': '直接添加照片',
      'photos.intro': '在插件里选择或拖入照片：先看分析预览、勾选确认要移除的水印区域，再一键去水印、适配屏幕、修复清晰度并优先加入轮播。',
      'photos.pick': '选择照片',
      'photos.drop': '也可以把照片拖到这里（JPG / PNG / WebP / BMP / TIFF，单次最多 20 张）',
      'photos.uploading': '正在上传 {current}/{total}：{name}',
      'photos.analyzing': '正在分析 {count} 张照片（水印提示、方向与清晰度）…',
      'photos.error': '照片处理失败：{detail}',
      'photos.analysisHints': '检测到 {count} 个可疑水印提示（可能误报）。请对照右侧标注预览，勾选确认要移除的区域；不勾选则原样保留。',
      'photos.analysisNone': '没有发现可疑水印提示。若预览中实际有水印，可在预览图上按住鼠标拖动画框；没有可直接加入轮播。',
      'photos.previewAlt': '{name} 的标注预览；可在图上拖动框选要修补的水印区域',
      'photos.candidate': '区域 {index} · 置信度 {confidence}',
      'photos.manualHint': '漏检或位置不准时：直接在标注预览图上按住鼠标拖动，画出需要修补的矩形；可以画多个。',
      'photos.manualCount': '已手动画框 {count} 个',
      'photos.clearManual': '清除手画框',
      'photos.manualEntry': '也可以精确输入区域坐标（键盘可用）',
      'photos.field.x': 'x',
      'photos.field.y': 'y',
      'photos.field.w': '宽',
      'photos.field.h': '高',
      'photos.addRegion': '添加区域',
      'photos.replaceConfirm': '当前还有未确认/未导入的照片。重新选择会丢弃这些待处理项，继续吗？',
      'photos.remove': '移除',
      'photos.removeAria': '移除这张待导入照片',
      'photos.analyzeFailed': '这张照片分析失败：{error}',
      'photos.analyzed': '分析完成：{count} 张照片。请对照标注预览确认水印区域，再确认加入轮播。',
      'photos.meta': '源图 {width}×{height} · {format} · EXIF 方向 {orientation} · 建议旋转：{rotation}',
      'photos.quality': '清晰度估计 {sharpness} · 噪声估计 {noise}',
      'photos.limit': '一次最多选择 {max} 张照片。',
      'photos.unsupported': '仅支持 JPG、PNG、WebP、BMP、TIFF 图片：{names}',
      'photos.tooLarge': '照片“{name}”超过 {max} MiB，请压缩后再试。',
      'photos.partialFail': '已导入 {imported} 张；{failed} 张未处理（可重新添加未成功的照片）',
      'photos.settings': '导入设置',
      'photos.rotation': '旋转',
      'photos.fit': '适配',
      'photos.focus': '焦点',
      'photos.enhance': '清晰度修复',
      'photos.import': '确认并加入轮播（{count} 张）',
      'photos.clearSelection': '清空照片',
      'photos.noReady': '当前没有分析成功的照片可导入。',
      'photos.opt.rotation.auto': '自动（竖图转横向）',
      'photos.opt.rotation.none': '保持方向',
      'photos.opt.rotation.ccw': '逆时针 90°',
      'photos.opt.rotation.cw': '顺时针 90°',
      'photos.opt.rotation.180': '旋转 180°',
      'photos.opt.fit.cover': '铺满裁剪',
      'photos.opt.fit.contain_blur': '整图居中 + 虚化背景',
      'photos.opt.focus.auto': '自动（人脸 / 居中）',
      'photos.opt.focus.center': '居中',
      'photos.opt.focus.top': '偏上',
      'photos.opt.focus.bottom': '偏下',
      'photos.opt.focus.left': '偏左',
      'photos.opt.focus.right': '偏右',
      'photos.enhanceLabel': '降噪 / 对比 / 锐化（传统修复）',
      'photos.analyzeTimeout': '分析超时，请稍后重试',
      'msg.imported': '已加入 {importedCount} 张壁纸；当前随机优先播放 {priorityCurrent}，其余优先待播 {priorityPending} 张。',
      'rec.title': 'AI 精准推荐',
      'rec.launcherTitle': 'AI 精准推荐（根据图库共性）',
      'rec.launcherAria': '打开 AI 精准推荐窗口',
      'rec.open': 'AI 精准推荐',
      'rec.intro': '从图库至少 20 张照片中分析色调、明暗、细节和主题共性，再到公开网络寻找相似壁纸。下载的候选会旋转适配屏幕并做传统清晰度修复；后台保留 50 张候选，这里每次展示 10 张。',
      'rec.eligible': '图库当前 {count} 张，满足至少 {min} 张的分析条件。',
      'rec.needMore': '图库当前 {count} 张，至少需要 {min} 张才能分析共性。',
      'rec.start': '开始 AI 分析并获取 50 张候选',
      'rec.starting': '正在分析并搜集候选…',
      'rec.loading': '正在读取推荐状态…',
      'rec.refresh': '刷新推荐',
      'rec.refreshing': '正在刷新推荐…',
      'rec.refreshAria': '从 50 张后台候选池刷新下一组 10 张推荐',
      'rec.rebuild': '重新分析图库并获取新候选',
      'rec.aiBadge': 'AI 模型 + 本地视觉特征',
      'rec.localBadge': '本地视觉特征（模型未启用或不可用）',
      'rec.common': '图库共性分析',
      'rec.themes': '主题',
      'rec.keywords': '关键词',
      'rec.queries': '检索词',
      'rec.palette': '图库主色',
      'rec.poolMeta': '候选池 {pool}/{target} 张 · 当前第 {batch} 批 · 展示 {current}/{total} 张',
      'rec.recommended': '精准推荐（{count} 张）',
      'rec.match': '匹配 {score}%',
      'rec.score': '风格分 {score}/100',
      'rec.scoreNote': '推荐分为 55% 本地视觉特征相似度 + 45% 标题/主题语义重合的启发式排序分，不是模型置信度或准确率；AI 模型用于共性总结与检索词，不参与逐张打分。',
      'rec.rightsShort': '推荐图为公开网页图片，版权归原作者，来源域名见每张卡片；仅供个人壁纸挑选，请勿商用或二次分发。',
      'rec.reason.palette': '色调接近',
      'rec.reason.tone': '冷暖明暗接近',
      'rec.reason.detail': '细节密度接近',
      'rec.reason.theme': '主题相关',
      'rec.reason.style': '风格接近',
      'rec.source': '来源 {domain}',
      'rec.updated': '更新于 {time}',
      'rec.previewHint': '双击或点击预览',
      'rec.previewAria': '预览大图：{title}',
      'rec.largePreview': '推荐大图预览：{title}',
      'rec.lightboxClose': '关闭大图预览',
      'rec.lightboxMeta': '来源 {domain} · 风格分 {score}/100',
      'rec.lightboxNote': '这是已按主屏尺寸处理后的壁纸预览；版权归原作者，仅供个人挑选。',
      'rec.applyButton': '一键应用',
      'rec.applying': '正在应用…',
      'rec.appliedButton': '已应用到桌面',
      'rec.applyAria': '把 {title} 应用到桌面并开始 30 分钟试用；到期加入壁纸轮播，可提前撤销',
      'rec.appliedNotice': '已把「{title}」应用到桌面，开始 30 分钟试用，并暂缓自动轮换。试用期满会自动加入壁纸轮播并切换到下一张；想提前结束可随时点上方「撤销应用」。',
      'rec.appliedNoticeNoHold': '已把「{title}」应用到桌面，开始 30 分钟试用。试用期满会自动加入壁纸轮播并切换到下一张；想提前结束可随时点上方「撤销应用」。',
      'rec.appliedAfterAdmit': '已把上一张「{previous}」加入壁纸轮播（{outputName}），并开始试用「{title}」30 分钟。',
      'rec.previewbarApplied': '推荐试用中',
      'rec.previewbarCountdown': '还剩 {time}',
      'rec.previewbarDue': '即将转入轮播',
      'rec.previewbarAutoAdmit': '试用满 30 分钟后，将自动加入壁纸轮播并切换到下一张。',
      'rec.previewbarAdmitted': '已加入轮播：{name}；到期后只需切换到下一张。',
      'rec.previewbarOverdue': '试用已到期，正在加入壁纸轮播并切换到下一张…',
      'rec.previewbarExpiryError': '到期转入暂时失败，将自动重试：{detail}',
      'rec.previewbarRestore': '撤销后恢复应用前壁纸：{name}',
      'rec.previewbarHeld': '自动轮换暂缓中；试用期满或撤销后会恢复。',
      'rec.previewbarBeforeMissing': '应用前的壁纸文件已不存在，暂时无法撤销。',
      'rec.previewbarStale': '桌面壁纸已被其他方式更改，本次预览不再生效。',
      'rec.previewbarStaleSub': '结束预览不会覆盖当前壁纸，只会清理预览并恢复由预览暂缓的轮换。',
      'rec.undo': '撤销应用',
      'rec.undoing': '正在撤销…',
      'rec.undoAria': '撤销本次推荐应用的桌面壁纸，并恢复应用前的壁纸',
      'rec.endPreview': '结束预览',
      'rec.undone': '已撤销推荐应用，桌面已恢复为应用前的壁纸。',
      'rec.undoneTaskRestored': '已撤销推荐应用，桌面壁纸和自动轮换都已恢复。',
      'rec.undoWarning': '已恢复应用前的壁纸，但自动轮换未能恢复：{detail} 请到壁纸管理里点「继续轮播」。',
      'rec.errNotFound': '这条推荐已不在候选池中；请刷新推荐后重试。',
      'rec.errNoWallpaper': '无法读取当前桌面壁纸，为保证能撤销，本次没有应用。',
      'rec.errNone': '当前没有可撤销的推荐预览。',
      'rec.errBeforeMissing': '应用前的壁纸文件已不存在，无法撤销；当前预览仍然保留。',
      'rec.errStale': '桌面壁纸已经由其他方式更改，没有覆盖当前壁纸；本次预览已结束。',
      'rec.errUnavailable': '桌面预览模块未加载，请重新加载插件后再试。',
      'rec.errDecisionRequired': '上一张推荐还在试用中，需要先决定是否把它加入壁纸轮播。',
      'rec.errLibraryFull': '个人图库已用到 w99，无法再按 wNN_名称.jpg 规则加入推荐；请先整理图库。',
      'rec.lightboxTrial': '试用还剩 {time} · 到期自动加入壁纸轮播并切换到下一张',
      'rec.expiredAdmitted': '30 分钟试用已满：「{title}」已作为 {outputName} 加入壁纸轮播，并自动切换到下一张「{nextName}」。',
      'rec.expiredAdmittedWarning': '30 分钟试用已满：「{title}」已作为 {outputName} 加入壁纸轮播，并切换到「{nextName}」；但自动轮换未能恢复：{detail} 请到壁纸管理里点「继续轮播」。',
      'rec.askKicker': '连续应用确认',
      'rec.askTitle': '要把刚才试用的壁纸加入轮播吗？',
      'rec.askDesc': '你正在试用上一张推荐，还没满 30 分钟。现在应用新的「{next}」前，请先决定如何保留「{previous}」。',
      'rec.askPrevious': '刚才试用',
      'rec.askNext': '即将试用',
      'rec.askNote': '加入轮播会把它以新的 wNN 文件名保留在图库；不加入则只保留新试用，撤销新试用会回到最初应用前的壁纸。',
      'rec.askAdmit': '加入轮播，继续试用新照片',
      'rec.askDiscard': '不加入，直接试用新照片',
      'rec.askCancel': '取消，继续用上一张',
      'rec.progress.prepare': '正在准备分析图库…',
      'rec.progress.analyze': '正在分析图库视觉共性 {current}/{total}…',
      'rec.progress.search': '正在联网检索相似壁纸 {current}/{total}：{query}',
      'rec.progress.download': '正在下载候选：已完成 {current}/{total} 张，尚有 {queueLeft} 条结果待尝试…',
      'rec.progress.process': '正在旋转适配、修复清晰度并加入候选池 {current}/{total}…',
      'rec.progress.done': '处理完成',
      'rec.busyHint': '需要联网下载并处理 50 张候选，通常约 2–4 分钟；可以关闭窗口，后台会继续处理，再打开可查看进度。',
      'rec.error': '推荐处理失败：{detail}',
      'rec.errorBusy': '后台正在生成推荐，请稍候。',
      'rec.errorNeedMore': '图库不足 20 张，暂时不能分析推荐。',
      'rec.built': '已建立 50 张候选池并展示 10 张精准推荐。',
      'rec.refreshed': '已从 50 张候选池刷新为下一组 10 张推荐。',
      'rec.copyright': '推荐图来自公开网页（来源域名见卡片），版权归原作者所有；仅供个人挑选壁纸，请勿商用或二次分发。',
      'rec.privacy': '分析阶段只向当前模型发送文件名与本地视觉统计，不上传照片；公开图片下载和所有处理均在本机完成。',
      'loading': '壁纸策展 · 正在读取…',
      'error.statusLoad': '壁纸状态读取失败：{detail}',
      'error.http': '壁纸服务返回了 HTTP {status}',
      'error.network': '无法连接壁纸服务：{detail}',
      'error.generic': '壁纸服务返回了错误。',
      'service.warning': '壁纸服务提示：{detail}',
      'notice.aria': '壁纸操作提示',
      'action.close': '关闭壁纸管理',
      'launcher.title': '壁纸策展（打开管理面板）',
      'launcher.aria': '打开壁纸策展管理',
      'dialog.subtitle': '壁纸策展管理',
      'priority.badge': '优先',
      'priority.line': '新图优先队列：还有 {count} 张待播；播完后继续原来的轮换顺序。',
      'priority.aria': '优先待播：{name}',
      'section.current': '当前壁纸',
      'section.currentAria': '当前壁纸 {name}',
      'section.interval': '轮换间隔',
      'section.presetsAria': '常用轮换间隔',
      'section.custom': '自定义',
      'section.customAria': '自定义轮换间隔（分钟）',
      'section.minutes': '分钟',
      'section.gallery': '图库',
      'section.galleryCount': '{count} 张',
      'section.galleryAria': '壁纸图库',
      'section.library': '图库',
      'section.unknownCurrent': '当前壁纸尚未确认',
      'section.subNotInstalled': '尚未安装自动轮换；点击「启用轮播」后由 Windows 计划任务按时切换',
      'section.subPaused': '自动轮换已暂停，当前壁纸会保持不变',
      'section.subNext': '下次自动切换：{time}',
      'section.subNoNext': '下一次切换时间由 Windows 计划任务安排',
      'section.unknownSub': '暂时无法读取 Windows 当前壁纸和计划任务，请点「重试」；读取成功后控制会恢复。',
      'section.taskFailed': '上次任务运行失败 · 错误码 {code}',
      'empty': '图库里还没有图片。请把命名为 wNN_名称.jpg 的图片放进上面的图库文件夹，再点刷新。',
      'thumb.current': '当前壁纸：{name}',
      'thumb.select': '设为壁纸：{name}',
      'interval.customInvalid': '请输入 1–1440 之间的整数分钟。',
      'msg.statusRefreshed': '已刷新壁纸状态。',
      'msg.intervalUpdated': '轮换间隔已改为每 {minutes} 分钟。',
      'msg.intervalSaved': '已保存间隔为 {minutes} 分钟；启用自动轮换后生效。',
      'msg.pauseOk': '已暂停自动轮换；当前壁纸保持不变。',
      'msg.pauseAlready': '自动轮换已经处于暂停状态。',
      'msg.pauseNotInstalled': '自动轮换尚未启用，无需暂停。',
      'msg.resumeOk': '已继续自动轮换。',
      'msg.resumeTrialActive': '推荐试用进行中，到期后会自动切换并恢复自动轮换；如需提前结束，请回到「AI 精准推荐」窗口点「撤销应用」。',
      'msg.resumeAlready': '自动轮换已经在运行。',
      'msg.resumeInstalled': '已启用自动轮换，每 {minutes} 分钟切换一张。',
      'msg.nextOk': '已切换下一张：{name}（{index}/{count}）。',
      'msg.previousOk': '已切换上一张：{name}（{index}/{count}）。',
      'msg.selectOk': '已设为壁纸：{name}（{index}/{count}）。',
      'err.interval': '轮换间隔需为 1–1440 之间的整数分钟。',
      'err.libraryEmpty': '图库中没有符合 wNN_名称.jpg 规则的图片。',
      'err.selectMissing': '请指定图库中的文件名或 0 起始序号。',
      'err.selectNotFound': '没有在图库中找到指定的图片。',
      'err.unknownAction': '未知操作。',
      'err.unsupported': '未实现的操作。',
      'err.operation': '操作失败：{detail}',
      'err.importNoSuccess': '没有照片成功导入，请查看照片错误后重试。',
    };

    const EN = {
      'app.aria': 'Wallpaper curator',
      'app.title': 'Wallpaper curator',
      'status.running': 'Running',
      'status.check': 'Needs attention',
      'status.paused': 'Paused',
      'status.notEnabled': 'Not enabled',
      'status.unknown': 'Status unknown',
      'summary.every': 'Every {minutes} min',
      'summary.intervalUnknown': 'Interval unknown',
      'summary.unknownShort': 'Retry to read the current status',
      'summary.noCurrent': 'No current wallpaper detected',
      'summary.outsideLibrary': 'Outside library: {name}',
      'summary.current': '{index} · {name}',
      'action.previous': 'Previous wallpaper',
      'action.next': 'Next wallpaper',
      'action.pause': 'Pause rotation',
      'action.resume': 'Resume rotation',
      'action.enable': 'Enable rotation',
      'action.retry': 'Retry',
      'action.busy': 'Working…',
      'action.gallery': 'Gallery',
      'action.collapse': 'Collapse',
      'action.refresh': 'Refresh',
      'action.refreshing': 'Refreshing…',
      'action.apply': 'Apply',
      'action.dismiss': 'Dismiss message',
      'busy.next': 'Switching to the next wallpaper…',
      'busy.previous': 'Switching to the previous wallpaper…',
      'busy.select': 'Applying the selected wallpaper…',
      'busy.interval': 'Updating the rotation interval…',
      'busy.pause': 'Pausing automatic rotation…',
      'busy.resume': 'Enabling or resuming automatic rotation…',
      'busy.refresh': 'Refreshing wallpaper status…',
      'busy.import': 'Processing photos and adding them to rotation…',
      'import.hint': 'You can also give photos to the agent in chat and say “add to wallpaper rotation”; it uses the same analysis, confirmation, and import workflow.',
      'photos.title': 'Add photos directly',
      'photos.intro': 'Choose or drop photos here: review the analysis preview, tick only the watermark regions you confirm, then remove them, fit the screen, restore clarity, and add the new pictures to rotation in one step.',
      'photos.pick': 'Choose photos',
      'photos.drop': 'or drop photos here (JPG / PNG / WebP / BMP / TIFF, up to 20 at once)',
      'photos.uploading': 'Uploading {current}/{total}: {name}',
      'photos.analyzing': 'Analyzing {count} photos (watermark hints, orientation, clarity)…',
      'photos.error': 'Photo processing failed: {detail}',
      'photos.analysisHints': 'Found {count} possible watermark hints (may be false positives). Compare with the labelled preview and tick only the regions you confirm to remove; unticked regions stay untouched.',
      'photos.analysisNone': 'No watermark hints found. If you can see a watermark in the preview, drag a rectangle on it with the mouse; otherwise add the photo directly.',
      'photos.previewAlt': 'Labelled preview of {name}; drag on it to mark watermark regions to repair',
      'photos.candidate': 'Region {index} · confidence {confidence}',
      'photos.manualHint': 'If a watermark was missed or the box is off, drag directly on the labelled preview to draw the rectangle to repair; you can draw several.',
      'photos.manualCount': '{count} hand-drawn boxes',
      'photos.clearManual': 'Clear hand-drawn boxes',
      'photos.manualEntry': 'Or enter region coordinates precisely (keyboard accessible)',
      'photos.field.x': 'x',
      'photos.field.y': 'y',
      'photos.field.w': 'width',
      'photos.field.h': 'height',
      'photos.addRegion': 'Add region',
      'photos.replaceConfirm': 'There are pending photos. Choosing new photos discards them. Continue?',
      'photos.remove': 'Remove',
      'photos.removeAria': 'Remove this photo from the import list',
      'photos.analyzeFailed': 'Could not analyze this photo: {error}',
      'photos.analyzed': 'Analysis finished for {count} photo(s). Review the labelled previews and confirm watermark regions before adding to rotation.',
      'photos.meta': 'Source {width}×{height} · {format} · EXIF orientation {orientation} · suggested rotation: {rotation}',
      'photos.quality': 'Sharpness estimate {sharpness} · noise estimate {noise}',
      'photos.limit': 'Choose at most {max} photos at once.',
      'photos.unsupported': 'Only JPG, PNG, WebP, BMP or TIFF images are supported: {names}',
      'photos.tooLarge': '“{name}” is larger than {max} MiB; compress it and try again.',
      'photos.partialFail': 'Imported {imported}; {failed} failed (you can add the failed photos again)',
      'photos.settings': 'Import settings',
      'photos.rotation': 'Rotation',
      'photos.fit': 'Fit',
      'photos.focus': 'Focus',
      'photos.enhance': 'Clarity restoration',
      'photos.import': 'Confirm and add to rotation ({count})',
      'photos.clearSelection': 'Clear photos',
      'photos.noReady': 'There are no successfully analyzed photos to import.',
      'photos.opt.rotation.auto': 'Auto (portrait to landscape)',
      'photos.opt.rotation.none': 'Keep orientation',
      'photos.opt.rotation.ccw': '90° counter-clockwise',
      'photos.opt.rotation.cw': '90° clockwise',
      'photos.opt.rotation.180': 'Rotate 180°',
      'photos.opt.fit.cover': 'Fill and crop',
      'photos.opt.fit.contain_blur': 'Contain whole picture + blurred sides',
      'photos.opt.focus.auto': 'Auto (faces / centered)',
      'photos.opt.focus.center': 'Center',
      'photos.opt.focus.top': 'Upper',
      'photos.opt.focus.bottom': 'Lower',
      'photos.opt.focus.left': 'Left',
      'photos.opt.focus.right': 'Right',
      'photos.enhanceLabel': 'Denoise / contrast / sharpen (classical restoration)',
      'photos.analyzeTimeout': 'Analysis timed out; please try again',
      'msg.imported': 'Added {importedCount} wallpapers. Now randomly playing {priorityCurrent} first; {priorityPending} more new picture(s) remain queued with priority.',
      'rec.title': 'AI picks',
      'rec.launcherTitle': 'AI picks from your wallpaper style',
      'rec.launcherAria': 'Open AI picks window',
      'rec.open': 'AI picks',
      'rec.intro': 'Analyzes tone, brightness, detail and theme commonality across at least 20 library photos, then finds similar wallpapers on the public web. Downloaded candidates are rotated to fit the screen and enhanced with classical processing. The backend keeps 50 candidates and this window shows 10 at a time.',
      'rec.eligible': 'The library has {count} photos, meeting the minimum of {min} for analysis.',
      'rec.needMore': 'The library has {count} photos; at least {min} are required to analyze commonality.',
      'rec.start': 'Analyze and fetch 50 candidates',
      'rec.starting': 'Analyzing and collecting candidates…',
      'rec.loading': 'Reading recommendation status…',
      'rec.refresh': 'Refresh picks',
      'rec.refreshing': 'Refreshing picks…',
      'rec.refreshAria': 'Show the next 10 picks from the 50-item backend pool',
      'rec.rebuild': 'Re-analyze the library and fetch new candidates',
      'rec.aiBadge': 'AI model + local visual features',
      'rec.localBadge': 'Local visual features (model disabled or unavailable)',
      'rec.common': 'Library commonality',
      'rec.themes': 'Themes',
      'rec.keywords': 'Keywords',
      'rec.queries': 'Search queries',
      'rec.palette': 'Library palette',
      'rec.poolMeta': 'Pool {pool}/{target} · batch {batch} · showing {current}/{total}',
      'rec.recommended': 'Top picks ({count})',
      'rec.match': '{score}% match',
      'rec.score': 'Style score {score}/100',
      'rec.scoreNote': 'The score is a heuristic ranking value: 55% local visual-feature similarity + 45% title/theme word overlap. It is not a model confidence or accuracy rate; the AI model only helps write the summary and search queries.',
      'rec.rightsShort': 'Recommended images come from public web pages and remain their authors’ property (domain shown on each card). Personal wallpaper selection only; do not redistribute commercially.',
      'rec.reason.palette': 'Palette match',
      'rec.reason.tone': 'Tone match',
      'rec.reason.detail': 'Detail match',
      'rec.reason.theme': 'Theme match',
      'rec.reason.style': 'Style match',
      'rec.source': 'Source {domain}',
      'rec.updated': 'Updated {time}',
      'rec.previewHint': 'Double-click or click to preview',
      'rec.previewAria': 'Preview large: {title}',
      'rec.largePreview': 'Recommended wallpaper preview: {title}',
      'rec.lightboxClose': 'Close large preview',
      'rec.lightboxMeta': 'Source {domain} · Style score {score}/100',
      'rec.lightboxNote': 'This is the wallpaper preview already processed for your primary screen; copyright remains with its author and it is for personal selection only.',
      'rec.applyButton': 'Apply',
      'rec.applying': 'Applying…',
      'rec.appliedButton': 'On desktop',
      'rec.applyAria': 'Apply {title} to the desktop for a 30-minute trial; it joins rotation at expiry and can be undone early',
      'rec.appliedNotice': 'Applied “{title}” to the desktop for a 30-minute trial and held automatic rotation. At expiry it joins wallpaper rotation automatically and switches to the next picture; use Undo apply above to end the trial early.',
      'rec.appliedNoticeNoHold': 'Applied “{title}” to the desktop for a 30-minute trial. At expiry it joins wallpaper rotation automatically and switches to the next picture; use Undo apply above to end the trial early.',
      'rec.appliedAfterAdmit': 'Added the previous “{previous}” to wallpaper rotation ({outputName}) and started a 30-minute trial of “{title}”.',
      'rec.previewbarApplied': 'Recommendation trial',
      'rec.previewbarCountdown': '{time} left',
      'rec.previewbarDue': 'Joining rotation',
      'rec.previewbarAutoAdmit': 'At the end of the 30-minute trial, this picture is added to wallpaper rotation automatically and the desktop switches to the next one.',
      'rec.previewbarAdmitted': 'Already in rotation: {name}; only the switch to the next picture remains at expiry.',
      'rec.previewbarOverdue': 'The trial has ended; adding it to wallpaper rotation and switching to the next picture…',
      'rec.previewbarExpiryError': 'The expiry step failed and will retry automatically: {detail}',
      'rec.previewbarRestore': 'Undo restores: {name}',
      'rec.previewbarHeld': 'Automatic rotation is held during the trial; it resumes at expiry or after undo.',
      'rec.previewbarBeforeMissing': 'The previous wallpaper file no longer exists, so undo is unavailable.',
      'rec.previewbarStale': 'The desktop wallpaper was changed another way; this preview is no longer on screen.',
      'rec.previewbarStaleSub': 'Ending the preview will not overwrite the current wallpaper; it only cleans up and releases any rotation held by this preview.',
      'rec.undo': 'Undo apply',
      'rec.undoing': 'Undoing…',
      'rec.undoAria': 'Undo this recommended wallpaper on the desktop and restore the previous wallpaper',
      'rec.endPreview': 'End preview',
      'rec.undone': 'Undo complete. The previous wallpaper is back.',
      'rec.undoneTaskRestored': 'Undo complete. Both the desktop wallpaper and automatic rotation are restored.',
      'rec.undoWarning': 'The previous wallpaper is back, but automatic rotation could not be resumed: {detail} Use Resume rotation in the wallpaper manager.',
      'rec.errNotFound': 'This recommendation is no longer in the candidate pool. Refresh picks and try again.',
      'rec.errNoWallpaper': 'The current desktop wallpaper could not be read, so for a safe undo this pick was not applied.',
      'rec.errNone': 'There is no recommended preview to undo.',
      'rec.errBeforeMissing': 'The previous wallpaper file no longer exists, so it cannot be restored; the current preview is still in place.',
      'rec.errStale': 'The desktop wallpaper was changed another way. It was not overwritten, and this preview has ended.',
      'rec.errUnavailable': 'The desktop preview module is not loaded. Reload the plugin and try again.',
      'rec.errDecisionRequired': 'The previous recommendation is still being trialed. Decide first whether to add it to rotation.',
      'rec.errLibraryFull': 'The library already uses w99, so a new wNN_name.jpg recommendation cannot be added. Tidy the library first.',
      'rec.lightboxTrial': '{time} left · at expiry it joins wallpaper rotation and switches to the next picture',
      'rec.expiredAdmitted': 'The 30-minute trial ended: “{title}” joined wallpaper rotation as {outputName}, and the desktop switched to {nextName}.',
      'rec.expiredAdmittedWarning': 'The 30-minute trial ended: “{title}” joined wallpaper rotation as {outputName}, and the desktop switched to {nextName}; automatic rotation could not resume: {detail} Use Resume rotation in the wallpaper manager.',
      'rec.askKicker': 'Consecutive apply check',
      'rec.askTitle': 'Add the wallpaper you just tried to rotation?',
      'rec.askDesc': 'The previous recommendation is still within its 30-minute trial. Before applying “{next}”, choose what to do with “{previous}”.',
      'rec.askPrevious': 'Just tried',
      'rec.askNext': 'Trying next',
      'rec.askNote': 'Add to rotation keeps it in your library under a new wNN filename. Don’t add replaces it with the new trial; undoing the new trial restores the wallpaper from before the first trial.',
      'rec.askAdmit': 'Add to rotation and try new photo',
      'rec.askDiscard': 'Don’t add; try new photo',
      'rec.askCancel': 'Cancel; keep using the previous photo',
      'rec.progress.prepare': 'Preparing library analysis…',
      'rec.progress.analyze': 'Analyzing library visual commonality {current}/{total}…',
      'rec.progress.search': 'Searching for similar wallpapers {current}/{total}: {query}',
      'rec.progress.download': 'Downloading candidates: {current}/{total} ready, {queueLeft} search results left to try…',
      'rec.progress.process': 'Rotating, fitting, enhancing and adding candidates {current}/{total}…',
      'rec.progress.done': 'Finished',
      'rec.busyHint': 'This downloads and processes 50 candidates and usually takes 2–4 minutes. You can close the window; processing continues in the background and you can reopen it to see progress.',
      'rec.error': 'Recommendation failed: {detail}',
      'rec.errorBusy': 'Recommendations are already being generated in the background.',
      'rec.errorNeedMore': 'The library has fewer than 20 photos; recommendations are not available yet.',
      'rec.built': 'Created a 50-candidate pool and selected 10 top picks.',
      'rec.refreshed': 'Refreshed to the next 10 picks from the 50-item pool.',
      'rec.copyright': 'Recommended images come from public web pages (source domain on each card) and remain the property of their authors. Use this personal wallpaper picker only; do not redistribute commercially.',
      'rec.privacy': 'Analysis sends only filenames and local visual statistics to your configured model, never photos. Public downloads and all processing stay on this computer.',
      'loading': 'Wallpaper curator · Reading status…',
      'error.statusLoad': 'Could not read wallpaper status: {detail}',
      'error.http': 'The wallpaper service returned HTTP {status}.',
      'error.network': 'Could not reach the wallpaper service: {detail}',
      'error.generic': 'The wallpaper service returned an error.',
      'service.warning': 'Wallpaper service: {detail}',
      'notice.aria': 'Wallpaper action message',
      'action.close': 'Close wallpaper manager',
      'launcher.title': 'Wallpaper curator (open manager)',
      'launcher.aria': 'Open Wallpaper curator manager',
      'dialog.subtitle': 'Wallpaper curator manager',
      'priority.badge': 'Priority',
      'priority.line': 'New-image priority queue: {count} still to play; old rotation resumes afterwards.',
      'priority.aria': 'Queued first: {name}',
      'section.current': 'Current wallpaper',
      'section.currentAria': 'Current wallpaper {name}',
      'section.interval': 'Rotation interval',
      'section.presetsAria': 'Common rotation intervals',
      'section.custom': 'Custom',
      'section.customAria': 'Custom rotation interval in minutes',
      'section.minutes': 'min',
      'section.gallery': 'Gallery',
      'section.galleryCount': '{count} images',
      'section.galleryAria': 'Wallpaper gallery',
      'section.library': 'Library',
      'section.unknownCurrent': 'Current wallpaper not confirmed',
      'section.subNotInstalled': 'Automatic rotation is not installed yet. Choose “Enable rotation” to let Windows Task Scheduler switch pictures on schedule.',
      'section.subPaused': 'Automatic rotation is paused; the current wallpaper stays unchanged.',
      'section.subNext': 'Next automatic switch: {time}',
      'section.subNoNext': 'Windows Task Scheduler controls the next switch time.',
      'section.unknownSub': 'Could not read the current Windows wallpaper or scheduled-task state. Choose Retry; the controls return after a successful read.',
      'section.taskFailed': 'Last task run failed · error code {code}',
      'empty': 'No pictures in the library yet. Add files named wNN_name.jpg to the folder above, then refresh.',
      'thumb.current': 'Current wallpaper: {name}',
      'thumb.select': 'Set as wallpaper: {name}',
      'interval.customInvalid': 'Enter a whole number of minutes from 1 to 1440.',
      'msg.statusRefreshed': 'Wallpaper status refreshed.',
      'msg.intervalUpdated': 'Rotation interval set to every {minutes} minutes.',
      'msg.intervalSaved': 'Saved {minutes} minutes. It will apply when rotation is enabled.',
      'msg.pauseOk': 'Rotation paused. The current wallpaper stays unchanged.',
      'msg.pauseAlready': 'Rotation is already paused.',
      'msg.pauseNotInstalled': 'Rotation is not enabled, so there is nothing to pause.',
      'msg.resumeOk': 'Rotation resumed.',
      'msg.resumeTrialActive': 'A recommendation trial is active. Rotation resumes automatically at expiry; to end it early, use Undo apply in the AI picks window.',
      'msg.resumeAlready': 'Rotation is already running.',
      'msg.resumeInstalled': 'Rotation enabled: a new wallpaper every {minutes} minutes.',
      'msg.nextOk': 'Next wallpaper: {name} ({index}/{count}).',
      'msg.previousOk': 'Previous wallpaper: {name} ({index}/{count}).',
      'msg.selectOk': 'Wallpaper set: {name} ({index}/{count}).',
      'err.interval': 'The interval must be a whole number from 1 to 1440 minutes.',
      'err.libraryEmpty': 'No pictures match wNN_name.jpg in the library.',
      'err.selectMissing': 'Choose a picture filename from the gallery or its 0-based position.',
      'err.selectNotFound': 'That picture is not in the library.',
      'err.unknownAction': 'Unknown action.',
      'err.unsupported': 'This action is not supported.',
      'err.operation': 'Operation failed: {detail}',
      'err.importNoSuccess': 'No photo could be imported. Check the photo errors and try again.',
    };

    const MESSAGE_KEYS = {
      'status.refreshed': 'msg.statusRefreshed',
      'interval.updated': 'msg.intervalUpdated',
      'interval.saved': 'msg.intervalSaved',
      'pause.notInstalled': 'msg.pauseNotInstalled',
      'pause.already': 'msg.pauseAlready',
      'pause.ok': 'msg.pauseOk',
      'resume.already': 'msg.resumeAlready',
      'resume.ok': 'msg.resumeOk',
      'resume.trialActive': 'msg.resumeTrialActive',
      'resume.installed': 'msg.resumeInstalled',
      'next.ok': 'msg.nextOk',
      'previous.ok': 'msg.previousOk',
      'select.ok': 'msg.selectOk',
      'import.ok': 'msg.imported',
    };

    const ERROR_KEYS = {
      'error.interval.invalid': 'err.interval',
      'error.library.empty': 'err.libraryEmpty',
      'error.select.missing': 'err.selectMissing',
      'error.select.notFound': 'err.selectNotFound',
      'error.unknownAction': 'err.unknownAction',
      'error.unsupported': 'err.unsupported',
      'error.operationFailed': 'err.operation',
      'error.import.noSuccess': 'err.importNoSuccess',
    };

    const BUSY_KEYS = {
      next: 'busy.next',
      previous: 'busy.previous',
      select: 'busy.select',
      interval: 'busy.interval',
      pause: 'busy.pause',
      resume: 'busy.resume',
      refresh: 'busy.refresh',
      import: 'busy.import',
    };

    const CSS = `
.wps-root {
  box-sizing: border-box;
  width: 100%;
  margin-top: 8px;
  color: var(--dsw-alias-label-primary);
  background: var(--dsw-alias-bg-layer-1);
  border: 1px solid var(--dsw-alias-border-l1);
  border-radius: 12px;
  font-family: inherit;
  font-size: 12px;
  line-height: 1.45;
  overflow: hidden;
}
.wps-root *, .wps-root *::before, .wps-root *::after { box-sizing: border-box; }
.wps-bar { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; min-height: 40px; padding: 6px 10px; }
.wps-title { display: inline-flex; align-items: center; gap: 6px; font-weight: 600; color: var(--dsw-alias-label-primary); white-space: nowrap; }
.wps-title svg { color: var(--dsw-alias-brand-primary); flex: none; }
.wps-summary { display: flex; align-items: center; gap: 6px; flex: 1 1 180px; min-width: 0; white-space: nowrap; overflow: hidden; color: var(--dsw-alias-label-secondary); }
.wps-status { display: inline-flex; align-items: center; gap: 5px; font-weight: 600; white-space: nowrap; }
.wps-tone-ok { color: var(--dsw-alias-state-success-primary); }
.wps-tone-warn { color: var(--dsw-alias-state-warn-primary); }
.wps-tone-idle { color: var(--dsw-alias-label-secondary); }
.wps-tone-error { color: var(--dsw-alias-state-error-primary); }
.wps-dot { width: 6px; height: 6px; border-radius: 50%; background: currentColor; flex: none; }
.wps-sep { color: var(--dsw-alias-border-l2); user-select: none; }
.wps-current-name { min-width: 0; overflow: hidden; text-overflow: ellipsis; }
.wps-actions { display: inline-flex; align-items: center; gap: 5px; margin-left: auto; }
.wps-btn { appearance: none; border: 1px solid var(--dsw-alias-border-l1); background: transparent; color: var(--dsw-alias-label-primary); border-radius: 7px; height: 26px; display: inline-flex; align-items: center; justify-content: center; gap: 4px; padding: 0 8px; font: inherit; cursor: pointer; white-space: nowrap; }
.wps-btn:hover:not(:disabled) { border-color: var(--dsw-alias-border-l2); background: var(--dsw-alias-bg-layer-2); }
.wps-btn:disabled { opacity: 0.5; cursor: default; }
.wps-btn:focus-visible, .wps-chip:focus-visible, .wps-thumb:focus-visible, .wps-input:focus-visible, .wps-linkbtn:focus-visible { outline: 2px solid var(--dsw-alias-brand-primary); outline-offset: 2px; }
.wps-icon-btn { width: 26px; padding: 0; }
.wps-emphasis { border-color: var(--dsw-alias-brand-primary); color: var(--dsw-alias-brand-primary); font-weight: 600; }
.wps-notice { display: flex; align-items: center; gap: 8px; padding: 6px 10px; border-top: 1px solid var(--dsw-alias-border-l1); background: var(--dsw-alias-bg-layer-2); }
.wps-notice-text { flex: 1; min-width: 0; overflow-wrap: anywhere; }
.wps-dismiss { appearance: none; border: 0; background: transparent; color: var(--dsw-alias-label-secondary); width: 22px; height: 22px; padding: 0; border-radius: 5px; cursor: pointer; font: inherit; line-height: 1; }
.wps-dismiss:hover { color: var(--dsw-alias-label-primary); }
.wps-dismiss:focus-visible { outline: 2px solid var(--dsw-alias-brand-primary); outline-offset: 2px; }
.wps-panel { border-top: 1px solid var(--dsw-alias-border-l1); padding: 12px; display: flex; flex-direction: column; gap: 12px; }
.wps-overview { display: flex; align-items: center; gap: 12px; min-width: 0; }
.wps-cover { flex: 0 0 144px; width: 144px; aspect-ratio: 16 / 10; border-radius: 8px; overflow: hidden; border: 1px solid var(--dsw-alias-border-l1); background: var(--dsw-alias-bg-layer-2); display: flex; align-items: center; justify-content: center; color: var(--dsw-alias-label-secondary); }
.wps-cover img { width: 100%; height: 100%; object-fit: cover; display: block; }
.wps-meta { min-width: 0; display: flex; flex-direction: column; gap: 3px; }
.wps-kicker { font-size: 11px; color: var(--dsw-alias-label-secondary); }
.wps-name { font-size: 14px; font-weight: 600; color: var(--dsw-alias-label-primary); overflow-wrap: anywhere; }
.wps-sub { color: var(--dsw-alias-label-secondary); overflow-wrap: anywhere; }
.wps-path { display: flex; gap: 5px; min-width: 0; color: var(--dsw-alias-label-secondary); font-size: 11px; }
.wps-path > span:first-child { flex: none; }
.wps-path > span:last-child { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.wps-interval { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
.wps-label { font-weight: 600; white-space: nowrap; margin-right: 2px; }
.wps-chips { display: inline-flex; align-items: center; gap: 5px; flex-wrap: wrap; }
.wps-chip { appearance: none; border: 1px solid var(--dsw-alias-border-l1); background: transparent; color: var(--dsw-alias-label-secondary); border-radius: 999px; padding: 3px 10px; height: 26px; font: inherit; cursor: pointer; white-space: nowrap; }
.wps-chip:hover:not(:disabled) { color: var(--dsw-alias-label-primary); border-color: var(--dsw-alias-border-l2); }
.wps-chip.is-active { color: var(--dsw-alias-brand-primary); border-color: var(--dsw-alias-brand-primary); font-weight: 600; }
.wps-chip:disabled { opacity: 0.5; cursor: default; }
.wps-custom { display: inline-flex; align-items: center; gap: 5px; margin-left: auto; color: var(--dsw-alias-label-secondary); }
.wps-input { width: 64px; height: 26px; padding: 0 6px; border-radius: 6px; border: 1px solid var(--dsw-alias-border-l1); background: var(--dsw-alias-bg-layer-2); color: var(--dsw-alias-label-primary); font: inherit; text-align: right; }
.wps-gallery-head { display: flex; align-items: center; gap: 8px; color: var(--dsw-alias-label-secondary); }
.wps-gallery-head > span:first-child { color: var(--dsw-alias-label-primary); font-weight: 600; }
.wps-gallery-head .wps-btn { margin-left: auto; height: 24px; }
.wps-gallery { display: grid; grid-template-columns: repeat(auto-fill, minmax(116px, 1fr)); gap: 8px; max-height: 284px; overflow: auto; padding: 2px; }
.wps-thumb { appearance: none; border: 1px solid var(--dsw-alias-border-l1); background: var(--dsw-alias-bg-layer-2); color: var(--dsw-alias-label-primary); padding: 0; border-radius: 8px; overflow: hidden; cursor: pointer; display: flex; flex-direction: column; text-align: left; font: inherit; min-width: 0; }
.wps-thumb:hover:not(:disabled) { border-color: var(--dsw-alias-border-l2); }
.wps-thumb:disabled { opacity: 0.55; cursor: default; }
.wps-thumb.is-current { outline: 2px solid var(--dsw-alias-brand-primary); outline-offset: 1px; border-color: transparent; }
.wps-thumb img { display: block; width: 100%; aspect-ratio: 16 / 10; object-fit: cover; background: var(--dsw-alias-bg-layer-1); }
.wps-thumb-caption { display: block; width: 100%; padding: 4px 6px; font-size: 11px; line-height: 1.35; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; color: var(--dsw-alias-label-primary); }
.wps-thumb.is-current .wps-thumb-caption { color: var(--dsw-alias-brand-primary); font-weight: 600; }
.wps-empty { padding: 18px 10px; text-align: center; color: var(--dsw-alias-label-secondary); border: 1px dashed var(--dsw-alias-border-l1); border-radius: 8px; overflow-wrap: anywhere; }
.wps-loading { color: var(--dsw-alias-label-secondary); padding: 10px 12px; }
.wps-linkbtn { appearance: none; border: 0; background: transparent; color: var(--dsw-alias-brand-primary); font: inherit; font-weight: 600; cursor: pointer; padding: 2px 4px; border-radius: 4px; }
@media (max-width: 520px) {
  .wps-cover { flex-basis: 112px; width: 112px; }
  .wps-custom { margin-left: 0; }
}
.wps-launcher {
  appearance: none;
  border: 1px solid transparent;
  background: transparent;
  color: var(--dsw-alias-label-secondary);
  width: 32px;
  height: 32px;
  padding: 0;
  border-radius: 8px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex: none;
  cursor: pointer;
}
.wps-launcher:hover, .wps-launcher[aria-expanded="true"] {
  color: var(--dsw-alias-label-primary);
  background: var(--dsw-alias-bg-layer-2);
  border-color: var(--dsw-alias-border-l1);
}
.wps-launcher:focus-visible { outline: 2px solid var(--dsw-alias-brand-primary); outline-offset: 2px; }
.wps-backdrop {
  position: fixed;
  inset: 0;
  z-index: 900;
  pointer-events: auto;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 24px;
  background: color-mix(in srgb, var(--dsw-alias-bg-base) 62%, transparent);
}
.wps-backdrop .wps-root {
  width: min(960px, 100%);
  max-height: calc(100vh - 48px);
  margin: 0;
  display: flex;
  flex-direction: column;
  border-radius: 16px;
  background: var(--dsw-alias-bg-layer-1);
  box-shadow: 0 20px 70px color-mix(in srgb, var(--dsw-alias-bg-base) 78%, transparent);
  outline: none;
  font-size: 13px;
}
.wps-backdrop .wps-bar { padding: 12px 16px; align-items: flex-start; }
.wps-backdrop .wps-title svg { flex: none; }
.wps-backdrop .wps-panel { padding: 16px; overflow-y: auto; min-height: 0; gap: 14px; }
.wps-backdrop .wps-panel > * { flex-shrink: 0; }
.wps-backdrop .wps-cover { flex-basis: 176px; width: 176px; }
.wps-backdrop .wps-gallery { grid-template-columns: repeat(auto-fill, minmax(132px, 1fr)); max-height: 330px; gap: 10px; }
.wps-backdrop .wps-btn { height: 30px; padding: 0 11px; }
.wps-backdrop .wps-icon-btn { width: 30px; padding: 0; }
.wps-backdrop .wps-chip { height: 30px; padding: 3px 12px; }
.wps-backdrop .wps-input { height: 30px; width: 72px; }
.wps-backdrop .wps-gallery-head .wps-btn { height: 28px; }
.wps-backdrop .wps-notice { padding: 8px 16px; }
.wps-thumb { position: relative; }
.wps-thumb.is-priority { border-color: var(--dsw-alias-brand-primary); }
.wps-priority-badge {
  position: absolute;
  top: 5px;
  left: 5px;
  z-index: 1;
  padding: 1px 7px;
  border: 1px solid var(--dsw-alias-border-l2);
  border-radius: 999px;
  background: var(--dsw-alias-bg-overlay);
  color: var(--dsw-alias-brand-primary);
  font-size: 10px;
  font-weight: 600;
  line-height: 1.5;
  pointer-events: none;
}
.wps-priority-line { color: var(--dsw-alias-brand-primary); font-weight: 600; overflow-wrap: anywhere; }
.wps-busy { padding: 6px 16px; border-top: 1px solid var(--dsw-alias-border-l1); background: var(--dsw-alias-bg-layer-2); color: var(--dsw-alias-label-secondary); font-size: 12px; }
.wps-import-hint { color: var(--dsw-alias-label-secondary); font-size: 12px; border-top: 1px dashed var(--dsw-alias-border-l1); padding-top: 10px; overflow-wrap: anywhere; }
.wps-photo-section { border: 1px solid var(--dsw-alias-border-l1); border-radius: 12px; background: var(--dsw-alias-bg-layer-2); padding: 12px; display: flex; flex-direction: column; gap: 10px; }
.wps-photo-head { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
.wps-photo-title { font-weight: 600; color: var(--dsw-alias-label-primary); font-size: 13px; }
.wps-photo-intro { color: var(--dsw-alias-label-secondary); font-size: 12px; line-height: 1.5; overflow-wrap: anywhere; }
.wps-photo-drop { border: 1px dashed var(--dsw-alias-border-l2); border-radius: 10px; padding: 10px 12px; display: flex; align-items: center; gap: 10px; flex-wrap: wrap; background: var(--dsw-alias-bg-layer-1); }
.wps-photo-drop.is-drag { border-color: var(--dsw-alias-brand-primary); background: var(--dsw-alias-bg-layer-2); }
.wps-photo-pick { appearance: none; border: 1px solid var(--dsw-alias-brand-primary); border-radius: 8px; height: 30px; padding: 0 12px; background: transparent; color: var(--dsw-alias-brand-primary); display: inline-flex; align-items: center; gap: 6px; font: inherit; font-weight: 600; cursor: pointer; white-space: nowrap; }
.wps-photo-pick:hover:not(:disabled) { background: var(--dsw-alias-bg-layer-2); }
.wps-photo-pick:disabled { opacity: 0.5; cursor: default; }
.wps-photo-pick:focus-visible, .wps-select:focus-visible, .wps-photo-clear:focus-visible, .wps-cand input:focus-visible { outline: 2px solid var(--dsw-alias-brand-primary); outline-offset: 2px; }
.wps-photo-drop-text { color: var(--dsw-alias-label-secondary); font-size: 12px; overflow-wrap: anywhere; }
.wps-photo-progress { color: var(--dsw-alias-brand-primary); font-weight: 600; font-size: 12px; overflow-wrap: anywhere; }
.wps-photo-list { display: flex; flex-direction: column; gap: 10px; }
.wps-photo-card { border: 1px solid var(--dsw-alias-border-l1); border-radius: 10px; padding: 10px; display: grid; grid-template-columns: minmax(220px, 1.25fr) minmax(210px, 1fr); gap: 12px; background: var(--dsw-alias-bg-layer-1); align-items: start; }
.wps-photo-visual { min-width: 0; display: flex; flex-direction: column; gap: 6px; }
.wps-photo-canvas { position: relative; display: inline-block; max-width: 100%; line-height: 0; cursor: crosshair; touch-action: none; user-select: none; border-radius: 8px; overflow: hidden; border: 1px solid var(--dsw-alias-border-l1); background: var(--dsw-alias-bg-layer-2); align-self: flex-start; }
.wps-photo-canvas.is-disabled { cursor: default; }
.wps-photo-canvas img { display: block; max-width: 100%; height: auto; pointer-events: none; user-select: none; }
.wps-photo-canvas-preview { position: absolute; inset: 0; pointer-events: auto; }
.wps-photo-box { position: absolute; box-sizing: border-box; border: 2px solid var(--dsw-alias-brand-primary); pointer-events: none; }
.wps-photo-box.is-picked { border-color: var(--dsw-alias-state-success-primary); background: color-mix(in srgb, var(--dsw-alias-state-success-primary) 16%, transparent); }
.wps-photo-box.is-manual { border-color: var(--dsw-alias-state-warn-primary); background: color-mix(in srgb, var(--dsw-alias-state-warn-primary) 12%, transparent); }
.wps-photo-box.is-draft { border-style: dashed; border-color: var(--dsw-alias-brand-primary); }
.wps-photo-caption { color: var(--dsw-alias-label-secondary); font-size: 11px; line-height: 1.45; overflow-wrap: anywhere; }
.wps-photo-side { min-width: 0; display: flex; flex-direction: column; gap: 6px; }
.wps-photo-name { font-weight: 600; color: var(--dsw-alias-label-primary); font-size: 13px; overflow-wrap: anywhere; }
.wps-photo-meta { color: var(--dsw-alias-label-secondary); font-size: 11.5px; line-height: 1.5; overflow-wrap: anywhere; }
.wps-cand-list { display: flex; flex-direction: column; gap: 4px; max-height: 132px; overflow: auto; padding: 2px; border: 1px solid var(--dsw-alias-border-l1); border-radius: 7px; background: var(--dsw-alias-bg-layer-2); }
.wps-cand { display: flex; align-items: flex-start; gap: 6px; color: var(--dsw-alias-label-primary); font-size: 12px; line-height: 1.4; cursor: pointer; padding: 2px 4px; }
.wps-cand input { accent-color: var(--dsw-alias-brand-primary); margin: 2px 0 0 0; flex: none; }
.wps-cand-coords { color: var(--dsw-alias-label-secondary); white-space: nowrap; }
.wps-photo-actions { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; }
.wps-photo-clear { appearance: none; border: 0; background: transparent; color: var(--dsw-alias-label-secondary); padding: 2px 4px; font: inherit; font-size: 12px; cursor: pointer; border-radius: 4px; }
.wps-photo-clear:hover { color: var(--dsw-alias-label-primary); }
.wps-photo-settings { display: flex; flex-wrap: wrap; align-items: flex-end; gap: 8px; border-top: 1px dashed var(--dsw-alias-border-l1); padding-top: 10px; }
.wps-photo-settings-title { flex: 0 0 100%; color: var(--dsw-alias-label-primary); font-weight: 600; font-size: 12px; }
.wps-field { display: flex; flex-direction: column; gap: 3px; color: var(--dsw-alias-label-secondary); font-size: 11px; min-width: 0; }
.wps-select { height: 28px; border-radius: 6px; border: 1px solid var(--dsw-alias-border-l1); background: var(--dsw-alias-bg-layer-1); color: var(--dsw-alias-label-primary); padding: 0 6px; font: inherit; font-size: 12px; max-width: 190px; }
.wps-photo-check { display: inline-flex; align-items: center; gap: 5px; color: var(--dsw-alias-label-primary); font-size: 12px; height: 28px; }
.wps-photo-check input { accent-color: var(--dsw-alias-brand-primary); }
.wps-photo-footer { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
.wps-photo-footer .wps-btn { height: 30px; }
.wps-photo-local-notice { border-radius: 8px; padding: 7px 9px; border: 1px solid var(--dsw-alias-border-l1); background: var(--dsw-alias-bg-layer-1); overflow-wrap: anywhere; }
.wps-manual-entry { border: 1px dashed var(--dsw-alias-border-l1); border-radius: 7px; padding: 4px 7px; color: var(--dsw-alias-label-secondary); font-size: 11.5px; }
.wps-manual-entry > summary { cursor: pointer; border-radius: 4px; user-select: none; }
.wps-manual-entry > summary:focus-visible { outline: 2px solid var(--dsw-alias-brand-primary); outline-offset: 2px; }
.wps-manual-fields { display: flex; align-items: flex-end; gap: 5px; flex-wrap: wrap; margin-top: 6px; }
.wps-manual-field { display: flex; flex-direction: column; gap: 2px; font-size: 10.5px; color: var(--dsw-alias-label-secondary); }
.wps-number { width: 58px; height: 26px; padding: 0 4px; border: 1px solid var(--dsw-alias-border-l1); border-radius: 5px; background: var(--dsw-alias-bg-layer-1); color: var(--dsw-alias-label-primary); font: inherit; font-size: 11.5px; }
.wps-number:focus-visible { outline: 2px solid var(--dsw-alias-brand-primary); outline-offset: 2px; }
@media (max-width: 640px) {
  .wps-backdrop { padding: 12px; }
  .wps-backdrop .wps-root { max-height: calc(100vh - 24px); }
  .wps-backdrop .wps-cover { flex-basis: 112px; width: 112px; }
  .wps-backdrop .wps-panel { padding: 12px; }
  .wps-backdrop .wps-bar { padding: 10px 12px; }
}
@media (max-width: 700px) {
  .wps-photo-card { grid-template-columns: 1fr; }
}
.wps-backdrop .wps-rec-root { width: min(1120px, 100%); }
.wps-rec-body { padding: 16px; overflow-y: auto; min-height: 0; display: flex; flex-direction: column; gap: 14px; }
.wps-rec-card-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(190px, 1fr)); gap: 12px; }
.wps-rec-card { border: 1px solid var(--dsw-alias-border-l1); border-radius: 10px; overflow: hidden; background: var(--dsw-alias-bg-layer-2); display: flex; flex-direction: column; min-width: 0; }
.wps-rec-shot-wrap { position: relative; width: 100%; }
.wps-rec-shot { appearance: none; position: relative; display: block; width: 100%; padding: 0; margin: 0; border: 0; background: var(--dsw-alias-bg-layer-1); color: var(--dsw-alias-label-primary); font: inherit; cursor: zoom-in; overflow: hidden; }
.wps-rec-shot:focus-visible { outline: 2px solid var(--dsw-alias-brand-primary); outline-offset: -2px; }
.wps-rec-expand { appearance: none; position: absolute; top: 6px; right: 6px; z-index: 2; display: inline-flex; align-items: center; justify-content: center; width: 27px; height: 27px; padding: 0; border: 1px solid rgba(255,255,255,0.24); border-radius: 7px; background: rgba(10,12,16,0.66); color: #fff; cursor: pointer; }
.wps-rec-expand:hover { background: rgba(10,12,16,0.9); }
.wps-rec-expand:focus-visible { outline: 2px solid var(--dsw-alias-brand-primary); outline-offset: 2px; }
.wps-rec-card-img { display: block; width: 100%; aspect-ratio: 16 / 10; object-fit: cover; background: var(--dsw-alias-bg-layer-1); transition: transform 0.18s ease; }
.wps-rec-shot:hover .wps-rec-card-img, .wps-rec-shot:focus-visible .wps-rec-card-img { transform: scale(1.025); }
.wps-rec-shot-hint { position: absolute; right: 6px; bottom: 6px; display: inline-flex; align-items: center; gap: 3px; padding: 1px 6px; border: 1px solid rgba(255,255,255,0.24); border-radius: 999px; background: rgba(10,12,16,0.72); color: #fff; font-size: 10px; font-weight: 600; line-height: 1.6; pointer-events: none; }
.wps-rec-apply { appearance: none; display: inline-flex; align-items: center; justify-content: center; gap: 5px; width: calc(100% - 18px); height: 30px; margin: 8px 9px 0; padding: 0 8px; border: 1px solid var(--dsw-alias-brand-primary); border-radius: 7px; background: transparent; color: var(--dsw-alias-brand-primary); font: inherit; font-size: 12px; font-weight: 600; cursor: pointer; white-space: nowrap; }
.wps-rec-apply:hover:not(:disabled) { background: color-mix(in srgb, var(--dsw-alias-brand-primary) 11%, transparent); }
.wps-rec-apply:focus-visible { outline: 2px solid var(--dsw-alias-brand-primary); outline-offset: 2px; }
.wps-rec-apply:disabled { cursor: default; opacity: 0.65; }
.wps-rec-apply.is-active { border-color: var(--dsw-alias-brand-primary); background: color-mix(in srgb, var(--dsw-alias-brand-primary) 16%, var(--dsw-alias-bg-layer-2)); color: var(--dsw-alias-brand-primary); opacity: 1; }
.wps-rec-apply.is-busy { opacity: 0.8; }
.wps-rec-card-body { padding: 8px 9px 9px; display: flex; flex-direction: column; gap: 5px; min-width: 0; }
.wps-rec-card-top { display: flex; align-items: center; justify-content: space-between; gap: 6px; }
.wps-rec-match { color: var(--dsw-alias-brand-primary); font-size: 11px; font-weight: 600; white-space: nowrap; flex: none; }
.wps-rec-card-title { color: var(--dsw-alias-label-primary); font-size: 12px; font-weight: 600; line-height: 1.35; min-height: 32px; display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; }
.wps-rec-domain { color: var(--dsw-alias-label-secondary); font-size: 11px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; flex: 1; min-width: 0; }
.wps-rec-reasons { display: flex; flex-wrap: wrap; gap: 4px; }
.wps-rec-reason { border: 1px solid var(--dsw-alias-border-l1); border-radius: 999px; padding: 1px 6px; color: var(--dsw-alias-label-secondary); font-size: 10px; white-space: nowrap; }
.wps-rec-intro { color: var(--dsw-alias-label-secondary); font-size: 12px; line-height: 1.55; overflow-wrap: anywhere; }
.wps-rec-panel { border: 1px solid var(--dsw-alias-border-l1); border-radius: 10px; padding: 12px; background: var(--dsw-alias-bg-layer-2); display: flex; flex-direction: column; gap: 9px; }
.wps-rec-panel-title { color: var(--dsw-alias-label-primary); font-size: 13px; font-weight: 600; }
.wps-rec-analysis-head { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
.wps-rec-badge { display: inline-flex; align-items: center; gap: 4px; border: 1px solid var(--dsw-alias-brand-primary); border-radius: 999px; padding: 1px 8px; color: var(--dsw-alias-brand-primary); font-size: 10.5px; font-weight: 600; white-space: nowrap; }
.wps-rec-badge.is-local { border-color: var(--dsw-alias-border-l2); color: var(--dsw-alias-label-secondary); }
.wps-rec-summary { color: var(--dsw-alias-label-primary); font-size: 13px; line-height: 1.6; overflow-wrap: anywhere; }
.wps-rec-fact { display: flex; align-items: flex-start; gap: 6px; color: var(--dsw-alias-label-secondary); font-size: 11.5px; line-height: 1.5; overflow-wrap: anywhere; }
.wps-rec-fact-label { color: var(--dsw-alias-label-primary); font-weight: 600; flex: none; }
.wps-rec-chips { display: flex; flex-wrap: wrap; gap: 5px; }
.wps-rec-chip { border: 1px solid var(--dsw-alias-border-l1); border-radius: 999px; padding: 1px 7px; background: var(--dsw-alias-bg-layer-1); color: var(--dsw-alias-label-secondary); font-size: 11px; white-space: nowrap; }
.wps-rec-swatches { display: inline-flex; align-items: center; gap: 4px; vertical-align: middle; margin-left: 3px; }
.wps-rec-swatch { width: 14px; height: 14px; border-radius: 4px; border: 1px solid var(--dsw-alias-border-l1); display: inline-block; }
.wps-rec-progress { border: 1px solid var(--dsw-alias-border-l1); border-radius: 10px; padding: 12px; background: var(--dsw-alias-bg-layer-2); display: flex; flex-direction: column; gap: 8px; }
.wps-rec-progress-label { color: var(--dsw-alias-brand-primary); font-weight: 600; font-size: 12px; overflow-wrap: anywhere; }
.wps-rec-track { height: 6px; border-radius: 999px; background: var(--dsw-alias-bg-layer-1); overflow: hidden; }
.wps-rec-fill { height: 100%; border-radius: inherit; background: var(--dsw-alias-brand-primary); transition: width 0.25s ease; }
.wps-rec-hint { color: var(--dsw-alias-label-secondary); font-size: 11.5px; line-height: 1.55; overflow-wrap: anywhere; }
.wps-rec-meta { display: flex; align-items: center; justify-content: space-between; gap: 8px; flex-wrap: wrap; color: var(--dsw-alias-label-secondary); font-size: 12px; }
.wps-rec-section-head { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
.wps-rec-section-title { color: var(--dsw-alias-label-primary); font-weight: 600; font-size: 13px; }
.wps-rec-footer { border-top: 1px dashed var(--dsw-alias-border-l1); padding-top: 10px; display: flex; flex-direction: column; gap: 4px; color: var(--dsw-alias-label-secondary); font-size: 11px; line-height: 1.55; overflow-wrap: anywhere; }
.wps-rec-actions { display: inline-flex; align-items: center; gap: 6px; flex-wrap: wrap; }
.wps-rec-loading { display: flex; align-items: center; gap: 8px; color: var(--dsw-alias-label-secondary); font-size: 12px; padding: 8px 0; }
.wps-rec-availability { color: var(--dsw-alias-label-secondary); font-size: 12px; line-height: 1.6; overflow-wrap: anywhere; }
.wps-rec-primary { border-color: var(--dsw-alias-brand-primary) !important; color: var(--dsw-alias-brand-primary) !important; font-weight: 600; }
.wps-rec-primary:hover:not(:disabled) { background: var(--dsw-alias-bg-layer-2) !important; }
.wps-launcher[aria-expanded="true"] { color: var(--dsw-alias-brand-primary); }
.wps-rec-previewbar { flex: none; display: flex; align-items: center; gap: 10px; flex-wrap: wrap; padding: 10px 16px; border-bottom: 1px solid var(--dsw-alias-border-l1); background: color-mix(in srgb, var(--dsw-alias-brand-primary) 9%, var(--dsw-alias-bg-layer-2)); }
.wps-rec-previewbar.is-stale { background: color-mix(in srgb, var(--dsw-alias-state-warn-primary) 10%, var(--dsw-alias-bg-layer-2)); }
.wps-rec-previewbar-info { flex: 1 1 320px; min-width: 0; display: flex; flex-direction: column; gap: 2px; }
.wps-rec-previewbar-title { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; color: var(--dsw-alias-label-primary); font-size: 12.5px; font-weight: 600; line-height: 1.45; overflow-wrap: anywhere; }
.wps-rec-previewbar-label { display: inline-flex; align-items: center; gap: 4px; color: var(--dsw-alias-brand-primary); white-space: nowrap; }
.wps-rec-previewbar.is-stale .wps-rec-previewbar-label { color: var(--dsw-alias-state-warn-primary); }
.wps-rec-previewbar-sub { color: var(--dsw-alias-label-secondary); font-size: 11.5px; line-height: 1.5; overflow-wrap: anywhere; }
.wps-rec-previewbar .wps-btn { flex: none; }
.wps-rec-countdown { display: inline-flex; align-items: center; padding: 1px 8px; border-radius: 999px; border: 1px solid var(--dsw-alias-brand-primary); color: var(--dsw-alias-brand-primary); background: color-mix(in srgb, var(--dsw-alias-brand-primary) 12%, transparent); font-size: 11px; font-weight: 600; font-variant-numeric: tabular-nums; white-space: nowrap; }
.wps-rec-countdown.is-due { border-color: var(--dsw-alias-state-warn-primary); color: var(--dsw-alias-state-warn-primary); background: color-mix(in srgb, var(--dsw-alias-state-warn-primary) 12%, transparent); }
.wps-rec-undo { border-color: var(--dsw-alias-brand-primary) !important; color: var(--dsw-alias-brand-primary) !important; font-weight: 600; }
.wps-rec-undo:hover:not(:disabled) { background: color-mix(in srgb, var(--dsw-alias-brand-primary) 11%, transparent) !important; }
.wps-rec-lightbox { position: fixed; inset: 0; z-index: 1000; display: flex; align-items: center; justify-content: center; padding: 24px; background: rgba(5,8,12,0.82); }
.wps-rec-lightbox-panel { width: min(1380px, 100%); max-height: calc(100vh - 48px); display: flex; flex-direction: column; overflow: hidden; border: 1px solid var(--dsw-alias-border-l2); border-radius: 14px; background: var(--dsw-alias-bg-layer-1); color: var(--dsw-alias-label-primary); box-shadow: 0 24px 80px rgba(0,0,0,0.5); outline: none; font-size: 13px; }
.wps-rec-lightbox-head { flex: none; display: flex; align-items: flex-start; gap: 12px; padding: 11px 14px; border-bottom: 1px solid var(--dsw-alias-border-l1); }
.wps-rec-lightbox-heading { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 2px; }
.wps-rec-lightbox-eyebrow { color: var(--dsw-alias-brand-primary); font-size: 11px; font-weight: 600; }
.wps-rec-lightbox-title { font-size: 14px; font-weight: 600; line-height: 1.45; overflow-wrap: anywhere; }
.wps-rec-lightbox-stage { flex: 1 1 auto; min-height: 0; display: flex; align-items: center; justify-content: center; overflow: hidden; background: #0d1015; }
.wps-rec-lightbox-stage img { display: block; width: auto; height: auto; max-width: 100%; max-height: max(200px, calc(100vh - 250px)); object-fit: contain; }
.wps-rec-lightbox-foot { flex: none; display: flex; align-items: center; gap: 12px; flex-wrap: wrap; padding: 11px 14px; border-top: 1px solid var(--dsw-alias-border-l1); }
.wps-rec-lightbox-info { flex: 1 1 280px; min-width: 0; display: flex; flex-direction: column; gap: 3px; }
.wps-rec-lightbox-meta { font-size: 12px; font-weight: 600; color: var(--dsw-alias-label-primary); overflow-wrap: anywhere; }
.wps-rec-lightbox-note { font-size: 11px; line-height: 1.45; color: var(--dsw-alias-label-secondary); overflow-wrap: anywhere; }
.wps-rec-lightbox-trial { color: var(--dsw-alias-brand-primary); font-weight: 600; }
.wps-rec-lightbox-actions { display: flex; align-items: center; gap: 7px; flex-wrap: wrap; }
.wps-rec-lightbox-actions .wps-btn { height: 32px; padding: 0 12px; }
.wps-rec-ask { position: fixed; inset: 0; z-index: 1100; display: flex; align-items: center; justify-content: center; padding: 24px; background: rgba(5,8,12,0.84); }
.wps-rec-ask-panel { width: min(760px, 100%); max-height: calc(100vh - 48px); overflow-y: auto; display: flex; flex-direction: column; gap: 11px; padding: 18px; border: 1px solid var(--dsw-alias-border-l2); border-radius: 16px; background: var(--dsw-alias-bg-layer-1); color: var(--dsw-alias-label-primary); box-shadow: 0 24px 80px rgba(0,0,0,0.55); outline: none; font-size: 13px; }
.wps-rec-ask-kicker { display: inline-flex; align-items: center; gap: 5px; color: var(--dsw-alias-brand-primary); font-size: 11px; font-weight: 600; }
.wps-rec-ask-title { margin: 0; font-size: 17px; line-height: 1.4; font-weight: 600; overflow-wrap: anywhere; }
.wps-rec-ask-desc { margin: 0; color: var(--dsw-alias-label-secondary); font-size: 12.5px; line-height: 1.6; overflow-wrap: anywhere; }
.wps-rec-ask-compare { display: grid; grid-template-columns: minmax(0, 1fr) auto minmax(0, 1fr); align-items: stretch; gap: 10px; }
.wps-rec-ask-card { min-width: 0; display: flex; flex-direction: column; gap: 6px; padding: 8px; border: 1px solid var(--dsw-alias-border-l1); border-radius: 10px; background: var(--dsw-alias-bg-layer-2); }
.wps-rec-ask-card.is-next { border-color: var(--dsw-alias-brand-primary); }
.wps-rec-ask-card img { display: block; width: 100%; aspect-ratio: 16 / 10; object-fit: cover; border-radius: 7px; background: var(--dsw-alias-bg-layer-1); }
.wps-rec-ask-tag { color: var(--dsw-alias-brand-primary); font-size: 10.5px; font-weight: 600; }
.wps-rec-ask-name { color: var(--dsw-alias-label-primary); font-size: 11.5px; line-height: 1.4; display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; overflow-wrap: anywhere; }
.wps-rec-ask-arrow { align-self: center; color: var(--dsw-alias-brand-primary); font-size: 18px; font-weight: 600; }
.wps-rec-ask-note { color: var(--dsw-alias-label-secondary); font-size: 11.5px; line-height: 1.55; overflow-wrap: anywhere; }
.wps-rec-ask-actions { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; padding-top: 4px; }
.wps-rec-ask-actions .wps-btn { height: 34px; padding: 0 12px; font-size: 12.5px; white-space: normal; text-align: left; }
.wps-rec-ask-primary { border-color: var(--dsw-alias-brand-primary) !important; color: var(--dsw-alias-brand-primary) !important; font-weight: 600; }
.wps-rec-ask-primary:hover:not(:disabled) { background: color-mix(in srgb, var(--dsw-alias-brand-primary) 12%, transparent) !important; }
.wps-rec-ask-cancel { margin-left: auto; }
@media (max-width: 640px) {
  .wps-rec-body { padding: 12px; }
  .wps-rec-card-grid { grid-template-columns: repeat(auto-fill, minmax(150px, 1fr)); gap: 9px; }
  .wps-rec-previewbar { padding: 9px 12px; }
  .wps-rec-lightbox { padding: 10px; }
  .wps-rec-lightbox-panel { max-height: calc(100vh - 20px); }
  .wps-rec-lightbox-stage img { max-height: max(160px, calc(100vh - 270px)); }
  .wps-rec-ask { padding: 10px; }
  .wps-rec-ask-panel { padding: 14px; max-height: calc(100vh - 20px); }
  .wps-rec-ask-compare { gap: 6px; }
  .wps-rec-ask-actions .wps-btn { width: 100%; }
  .wps-rec-ask-cancel { margin-left: 0; }
}
`;

    function Svg({ size = 14, children }) {
      return h('svg', {
        width: size, height: size, viewBox: '0 0 24 24', fill: 'none',
        stroke: 'currentColor', strokeWidth: 1.8, strokeLinecap: 'round', strokeLinejoin: 'round',
        'aria-hidden': true, focusable: 'false',
      }, children);
    }

    function ImageGlyph({ size = 15 }) {
      return h(Svg, { size }, h('rect', { x: 3, y: 5, width: 18, height: 14, rx: 3 }), h('circle', { cx: 8.2, cy: 10, r: 1.4, fill: 'currentColor', stroke: 'none' }), h('path', { d: 'M4.5 17l4.7-4.8 3.1 2.8 2.5-2.3 4.7 4.3' }));
    }

    function SparklesGlyph({ size = 18 }) {
      return h(Svg, { size },
        h('path', { d: 'M11 3.5l1.7 4.4 4.4 1.7-4.4 1.7L11 15.7 9.3 11.3 4.9 9.6l4.4-1.7z' }),
        h('path', { d: 'M18.3 13.4l.9 2.2 2.2.9-2.2.9-.9 2.2-.9-2.2-2.2-.9 2.2-.9z' }),
        h('path', { d: 'M5.1 16.2l.6 1.5 1.5.6-1.5.6-.6 1.5-.6-1.5-1.5-.6 1.5-.6z' }));
    }

    function RefreshGlyph({ size = 14 }) {
      return h(Svg, { size },
        h('path', { d: 'M20 11a8 8 0 0 0-14.7-3.7L4 9' }),
        h('path', { d: 'M4 4v5h5' }),
        h('path', { d: 'M4 13a8 8 0 0 0 14.7 3.7L20 15' }),
        h('path', { d: 'M20 20v-5h-5' }));
    }

    function UndoGlyph({ size = 14 }) {
      return h(Svg, { size },
        h('path', { d: 'M9 14L4 9l5-5' }),
        h('path', { d: 'M4 9h10a6 6 0 0 1 0 12h-3' }));
    }

    function CheckGlyph({ size = 14 }) {
      return h(Svg, { size }, h('path', { d: 'M5 12.5l4.2 4.2L19 6.8' }));
    }

    function ExpandGlyph({ size = 12 }) {
      return h(Svg, { size },
        h('path', { d: 'M14 4h6v6' }),
        h('path', { d: 'M20 4l-7 7' }),
        h('path', { d: 'M10 20H4v-6' }),
        h('path', { d: 'M4 20l7-7' }));
    }

    function fillTemplate(template, params) {
      if (!params) return template;
      return template.replace(/\{(\w+)\}/g, (match, name) => (name in params ? String(params[name]) : match));
    }

    function shortName(name) {
      return String(name || '').replace(/^w\d+_/i, '').replace(/\.jpg$/i, '').replaceAll('_', ' ').trim() || String(name || '');
    }
    function padded(index) { return String(index + 1).padStart(2, '0'); }
    function imageUrl(name) { return API + '/image/' + encodeURIComponent(name); }
    function formatTime(value) {
      if (!value) return '';
      const date = new Date(value);
      if (Number.isNaN(date.getTime())) return '';
      return date.toLocaleString(undefined, { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' });
    }
    function formatCountdown(totalSeconds) {
      const seconds = Math.max(0, Math.ceil(Number(totalSeconds) || 0));
      return String(Math.floor(seconds / 60)).padStart(2, '0') + ':' + String(seconds % 60).padStart(2, '0');
    }

    function messageParams(body) {
      const status = body && body.status ? body.status : {};
      const picked = body && body.picked ? body.picked : {};
      const count = Array.isArray(status.images) ? status.images.length : '';
      const displayIndex = Number.isInteger(picked.index)
        ? picked.index + 1
        : (status.current && Number.isInteger(status.current.index) ? status.current.index + 1 : '');
      return {
        minutes: status.rotation ? status.rotation.intervalMinutes : '',
        count,
        name: picked.name || (status.current && status.current.name) || '',
        index: displayIndex,
        importedCount: Array.isArray(body && body.imported) ? body.imported.length : '',
        priorityCurrent: body && body.priority && body.priority.current ? body.priority.current : '',
        priorityPending: body && body.priority && Array.isArray(body.priority.pending) ? body.priority.pending.length : 0,
        detail: body && body.error ? body.error : '',
      };
    }

    function errorNotice(body, t) {
      if (body && typeof body.code === 'string' && ERROR_KEYS[body.code]) {
        return { tone: 'error', textKey: ERROR_KEYS[body.code], params: { detail: body.error || '' } };
      }
      return { tone: 'error', text: (body && body.error) || t('error.generic') };
    }

    function PhotoImporter({ t, act, busy: parentBusy, onActivity }) {
      const [items, setItems] = React.useState([]);
      const [photoBusy, setPhotoBusy] = React.useState('');
      const [progress, setProgress] = React.useState('');
      const [notice, setNotice] = React.useState(null);
      const [selected, setSelected] = React.useState({});
      const [manual, setManual] = React.useState({});
      const [manualInputs, setManualInputs] = React.useState({});
      const [draft, setDraft] = React.useState(null);
      const [settings, setSettings] = React.useState({ rotation: 'auto', fit: 'cover', focus: 'auto', enhance: true });
      const [dragOver, setDragOver] = React.useState(false);
      const fileRef = React.useRef(null);
      const batchRef = React.useRef(null);
      const draftRef = React.useRef(null);
      const aliveRef = React.useRef(true);
      const importingRef = React.useRef(false);

      function cleanupBatch(batch) {
        if (!batch) return;
        if (batchRef.current === batch) batchRef.current = null;
        fetch(API + '/upload/cleanup', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ batch }),
          keepalive: true,
        }).catch(() => {});
      }

      function notifyActivity(active) {
        if (typeof onActivity === 'function') onActivity(Boolean(active));
      }

      React.useEffect(() => {
        aliveRef.current = true;
        return () => {
          aliveRef.current = false;
          // Never remove uploads out from under a running Host import; that
          // request cleans its batch when it settles instead.
          if (batchRef.current && !importingRef.current) cleanupBatch(batchRef.current);
        };
      }, []);

      function noticeText(item) {
        if (!item) return '';
        if (item.text) return item.text;
        if (item.textKey) return t(item.textKey, item.params || {});
        return '';
      }

      async function uploadAndAnalyze(fileList) {
        if (parentBusy || photoBusy) return;
        const files = Array.from(fileList || []);
        if (files.length === 0) return;
        if (files.length > PHOTO_MAX) {
          setNotice({ tone: 'error', textKey: 'photos.limit', params: { max: PHOTO_MAX } });
          return;
        }
        const unsupported = files.filter((file) => !PHOTO_ACCEPT_RE.test(file.name || ''));
        if (unsupported.length > 0) {
          setNotice({ tone: 'error', textKey: 'photos.unsupported', params: { names: unsupported.map((f) => f.name).join('、') } });
          return;
        }
        const oversized = files.find((file) => Number(file.size) > PHOTO_MAX_BYTES);
        if (oversized) {
          setNotice({ tone: 'error', textKey: 'photos.tooLarge', params: { name: oversized.name, max: 120 } });
          return;
        }
        if (items.length > 0 && typeof window !== 'undefined' && typeof window.confirm === 'function' && !window.confirm(t('photos.replaceConfirm'))) {
          return;
        }
        if (batchRef.current) cleanupBatch(batchRef.current);
        setItems([]);
        setSelected({});
        setManual({});
        setManualInputs({});
        setDraft(null);
        draftRef.current = null;
        setNotice(null);
        const batch = 'ui-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 12);
        batchRef.current = batch;
        const uploaded = [];
        setPhotoBusy('upload');
        notifyActivity(true);
        try {
          for (let index = 0; index < files.length; index += 1) {
            if (!aliveRef.current) return;
            setProgress(t('photos.uploading', { current: index + 1, total: files.length, name: files[index].name }));
            const response = await fetch(API + '/upload?batch=' + encodeURIComponent(batch) + '&name=' + encodeURIComponent(files[index].name || 'photo.jpg'), {
              method: 'POST',
              headers: { 'Content-Type': files[index].type || 'application/octet-stream' },
              cache: 'no-store',
              body: files[index],
            });
            let body = null;
            try { body = await response.json(); } catch { /* non-JSON error */ }
            if (!response.ok || !body || body.ok !== true) {
              throw new Error((body && body.error) || 'HTTP ' + response.status);
            }
            uploaded.push(body.path);
          }
          if (!aliveRef.current) return;
          setPhotoBusy('analyze');
          setProgress(t('photos.analyzing', { count: uploaded.length }));
          const response = await fetch(API + '/action', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            cache: 'no-store',
            body: JSON.stringify({ action: 'analyze', paths: uploaded }),
          });
          let body = null;
          try { body = await response.json(); } catch { /* non-JSON error */ }
          if (!response.ok || !body || body.ok !== true) throw new Error((body && body.error) || 'HTTP ' + response.status);
          if (!aliveRef.current) return;
          const byPath = new Map((Array.isArray(body.analysis) ? body.analysis : []).map((entry) => [pathKey(entry.sourcePath), entry]));
          const nextItems = uploaded.map((filePath, index) => {
            const analysis = byPath.get(pathKey(filePath)) || { ok: false, error: t('photos.analyzeTimeout') };
            return { path: filePath, name: files[index] && files[index].name ? files[index].name : filePath.split(/[\\/]/).pop(), size: files[index] ? files[index].size : 0, analysis };
          });
          setItems(nextItems);
          const okCount = nextItems.filter((item) => item.analysis && item.analysis.ok).length;
          if (okCount === 0) {
            const detail = (nextItems.find((item) => item.analysis && item.analysis.error) || {}).analysis;
            setNotice({ tone: 'error', textKey: 'photos.error', params: { detail: detail ? detail.error : t('photos.noReady') } });
          } else {
            setNotice({ tone: 'ok', text: t('photos.analyzed', { count: okCount }) });
          }
        } catch (reason) {
          cleanupBatch(batch);
          if (aliveRef.current) setNotice({ tone: 'error', textKey: 'photos.error', params: { detail: String(reason && reason.message ? reason.message : reason) } });
        } finally {
          if (aliveRef.current) {
            setPhotoBusy('');
            setProgress('');
            notifyActivity(false);
          }
        }
      }

      function removePhoto(index) {
        if (parentBusy || photoBusy) return;
        const item = items[index];
        if (!item) return;
        const next = items.filter((_, i) => i !== index);
        setItems(next);
        setSelected((prev) => {
          const copy = { ...prev };
          for (const key of Object.keys(copy)) if (key.startsWith(item.path + '::')) delete copy[key];
          return copy;
        });
        setManual((prev) => {
          const copy = { ...prev };
          delete copy[item.path];
          return copy;
        });
        setManualInputs((prev) => {
          const copy = { ...prev };
          delete copy[item.path];
          return copy;
        });
        if (next.length === 0 && batchRef.current) cleanupBatch(batchRef.current);
      }

      function clearAll() {
        if (parentBusy || photoBusy) return;
        if (batchRef.current) cleanupBatch(batchRef.current);
        setItems([]);
        setSelected({});
        setManual({});
        setManualInputs({});
        setDraft(null);
        draftRef.current = null;
        setNotice(null);
      }

      function toggleCandidate(key) {
        setSelected((prev) => ({ ...prev, [key]: !prev[key] }));
      }

      function typedManualRegion(item) {
        const values = manualInputs[item.path];
        if (!values) return null;
        const fields = ['x', 'y', 'w', 'h'];
        if (fields.some((field) => values[field] === undefined || values[field] === '')) return null;
        const [x, y, w, h] = fields.map((field) => Number(values[field]));
        if (![x, y, w, h].every(Number.isInteger)) return null;
        const width = Number(item.analysis && item.analysis.width);
        const height = Number(item.analysis && item.analysis.height);
        if (x < 0 || y < 0 || w < 4 || h < 4 || x + w > width || y + h > height) return null;
        return [x, y, w, h];
      }

      function updateManualInput(path, field, value) {
        setManualInputs((prev) => ({
          ...prev,
          [path]: { x: '', y: '', w: '', h: '', ...(prev[path] || {}), [field]: value },
        }));
      }

      function addTypedRegion(event, item) {
        event.preventDefault();
        if (controlsDisabled) return;
        const region = typedManualRegion(item);
        if (!region) return;
        setManual((prev) => ({ ...prev, [item.path]: [...(prev[item.path] || []), region] }));
        setManualInputs((prev) => ({ ...prev, [item.path]: { x: '', y: '', w: '', h: '' } }));
      }

      function pointerDown(event, index, item) {
        if (parentBusy || photoBusy || !item.analysis || item.analysis.ok !== true) return;
        if (event.pointerType === 'mouse' && event.button !== 0) return;
        event.preventDefault();
        const rect = event.currentTarget.getBoundingClientRect();
        if (rect.width <= 0 || rect.height <= 0) return;
        const fx = clamp01((event.clientX - rect.left) / rect.width);
        const fy = clamp01((event.clientY - rect.top) / rect.height);
        try { event.currentTarget.setPointerCapture(event.pointerId); } catch { /* synthetic pointer */ }
        const next = {
          index, path: item.path, x0: fx, y0: fy, x1: fx, y1: fy,
          rect: { left: rect.left, top: rect.top, width: rect.width, height: rect.height },
        };
        draftRef.current = next;
        setDraft({ ...next });
      }

      function pointerMove(event) {
        const current = draftRef.current;
        if (!current) return;
        const fx = clamp01((event.clientX - current.rect.left) / current.rect.width);
        const fy = clamp01((event.clientY - current.rect.top) / current.rect.height);
        current.x1 = fx;
        current.y1 = fy;
        setDraft({ ...current });
      }

      function pointerCancel() {
        draftRef.current = null;
        setDraft(null);
      }

      function pointerUp(event) {
        const current = draftRef.current;
        if (!current) return;
        draftRef.current = null;
        setDraft(null);
        try { event.currentTarget.releasePointerCapture(event.pointerId); } catch { /* already released */ }
        const item = items[current.index];
        if (!item || !item.analysis || item.analysis.ok !== true) return;
        const fx = clamp01((event.clientX - current.rect.left) / current.rect.width);
        const fy = clamp01((event.clientY - current.rect.top) / current.rect.height);
        const left = Math.min(current.x0, fx);
        const right = Math.max(current.x0, fx);
        const top = Math.min(current.y0, fy);
        const bottom = Math.max(current.y0, fy);
        const width = Number(item.analysis.width);
        const height = Number(item.analysis.height);
        const x = Math.max(0, Math.round(left * width));
        const y = Math.max(0, Math.round(top * height));
        const w = Math.max(0, Math.min(width - x, Math.round((right - left) * width)));
        const h = Math.max(0, Math.min(height - y, Math.round((bottom - top) * height)));
        if (w < 4 || h < 4) return;
        setManual((prev) => ({ ...prev, [item.path]: [...(prev[item.path] || []), [x, y, w, h]] }));
      }

      function selectedRegionsFor(item) {
        const regions = [];
        const candidates = item.analysis && Array.isArray(item.analysis.watermarkCandidates) ? item.analysis.watermarkCandidates : [];
        candidates.forEach((candidate, index) => {
          if (selected[item.path + '::' + index]) regions.push([candidate.x, candidate.y, candidate.width, candidate.height]);
        });
        for (const region of manual[item.path] || []) regions.push(region);
        return regions;
      }

      async function importSelected() {
        if (parentBusy || photoBusy) return;
        const ready = items.filter((item) => item.analysis && item.analysis.ok === true);
        if (ready.length === 0) {
          setNotice({ tone: 'error', text: t('photos.noReady') });
          return;
        }
        const paths = ready.map((item) => item.path);
        const watermarks = ready.map((item) => {
          const regions = selectedRegionsFor(item);
          return regions.length > 0 ? { path: item.path, mode: 'remove', regions } : { path: item.path, mode: 'none' };
        });
        setPhotoBusy('import');
        setNotice(null);
        importingRef.current = true;
        notifyActivity(true);
        try {
          const body = await act('import', {
            paths,
            watermarks,
            rotation: settings.rotation,
            fit: settings.fit,
            focus: settings.focus,
            enhance: settings.enhance,
          });
          if (body && body.ok) {
            cleanupBatch(batchRef.current);
            if (!aliveRef.current) return;
            setItems([]);
            setSelected({});
            setManual({});
            setManualInputs({});
            setDraft(null);
            draftRef.current = null;
            const failed = Array.isArray(body.failed) ? body.failed : [];
            if (failed.length > 0) {
              setNotice({
                tone: 'error',
                textKey: 'photos.partialFail',
                params: {
                  imported: Array.isArray(body.imported) ? body.imported.length : 0,
                  failed: failed.length,
                  detail: failed[0].error || '',
                },
              });
            }
          } else {
            // The parent surface already shows the localized error notice.
            if (!aliveRef.current) cleanupBatch(batchRef.current);
          }
        } finally {
          importingRef.current = false;
          if (aliveRef.current) {
            setPhotoBusy('');
            notifyActivity(false);
          }
        }
      }

      const readyCount = items.filter((item) => item.analysis && item.analysis.ok === true).length;
      const controlsDisabled = !!parentBusy || !!photoBusy;
      const hasReady = readyCount > 0;

      return h('section', { className: 'wps-photo-section', 'aria-label': t('photos.title'), 'aria-busy': photoBusy ? 'true' : undefined },
        h('div', { className: 'wps-photo-head' },
          h('span', { className: 'wps-photo-title' }, t('photos.title')),
        ),
        h('div', { className: 'wps-photo-intro' }, t('photos.intro')),
        h('div', {
          className: 'wps-photo-drop' + (dragOver ? ' is-drag' : ''),
          onDragOver: (event) => { event.preventDefault(); if (!controlsDisabled) setDragOver(true); },
          onDragLeave: (event) => { event.preventDefault(); setDragOver(false); },
          onDrop: (event) => {
            event.preventDefault();
            setDragOver(false);
            if (!controlsDisabled) void uploadAndAnalyze(Array.from((event.dataTransfer && event.dataTransfer.files) || []));
          },
        },
        h('input', {
          ref: fileRef, type: 'file', accept: 'image/jpeg,image/png,image/webp,image/bmp,image/tiff,.jpg,.jpeg,.png,.webp,.bmp,.tif,.tiff',
          multiple: true, style: { display: 'none' }, tabIndex: -1, 'aria-hidden': 'true',
          onChange: (event) => {
            const files = Array.from(event.target.files || []);
            event.target.value = '';
            void uploadAndAnalyze(files);
          },
        }),
        h('button', {
          type: 'button', className: 'wps-photo-pick', disabled: controlsDisabled,
          onClick: () => { if (fileRef.current) fileRef.current.click(); },
        }, h(Svg, { size: 16 }, h('path', { d: 'M12 5v14M5 12h14' })), t('photos.pick')),
        h('span', { className: 'wps-photo-drop-text' }, t('photos.drop'))),
        (photoBusy === 'upload' || photoBusy === 'analyze') && progress && h('div', { className: 'wps-photo-progress', role: 'status', 'aria-live': 'polite' }, progress),
        notice && h('div', { className: 'wps-photo-local-notice', role: notice.tone === 'error' ? 'alert' : 'status', 'aria-live': 'polite' },
          h('span', { className: notice.tone === 'error' ? 'wps-tone-error' : 'wps-tone-ok' }, noticeText(notice))),
        items.length > 0 && h('div', { className: 'wps-photo-list' },
          items.map((item, index) => {
            const analysis = item.analysis || {};
            const ok = analysis.ok === true;
            const candidates = ok && Array.isArray(analysis.watermarkCandidates) ? analysis.watermarkCandidates : [];
            const manualRegions = manual[item.path] || [];
            const typedInput = manualInputs[item.path] || {};
            const typedValid = ok && typedManualRegion(item) !== null;
            const drawDisabled = controlsDisabled || !ok;
            const draftForItem = draft && draft.index === index ? draft : null;
            return h('article', { className: 'wps-photo-card', key: item.path },
              h('div', { className: 'wps-photo-visual' },
                ok && analysis.previewPath
                  ? h('div', { className: 'wps-photo-canvas' + (drawDisabled ? ' is-disabled' : '') },
                      h('img', { src: API + '/analysis-preview?path=' + encodeURIComponent(analysis.previewPath), alt: t('photos.previewAlt', { name: item.name }), draggable: false }),
                      h('div', {
                        className: 'wps-photo-canvas-preview',
                        onPointerDown: (event) => pointerDown(event, index, item),
                        onPointerMove: pointerMove,
                        onPointerUp: pointerUp,
                        onPointerCancel: pointerCancel,
                      },
                      candidates.map((candidate, ci) => {
                        const picked = !!selected[item.path + '::' + ci];
                        if (!picked) return null;
                        return h('span', {
                          key: 'c' + ci, className: 'wps-photo-box is-picked', 'aria-hidden': 'true',
                          style: { left: (candidate.x / analysis.width * 100) + '%', top: (candidate.y / analysis.height * 100) + '%', width: (candidate.width / analysis.width * 100) + '%', height: (candidate.height / analysis.height * 100) + '%' },
                        });
                      }),
                      manualRegions.map((region, ri) => h('span', {
                        key: 'm' + ri, className: 'wps-photo-box is-manual', 'aria-hidden': 'true',
                        style: { left: (region[0] / analysis.width * 100) + '%', top: (region[1] / analysis.height * 100) + '%', width: (region[2] / analysis.width * 100) + '%', height: (region[3] / analysis.height * 100) + '%' },
                      })),
                      draftForItem && h('span', {
                        className: 'wps-photo-box is-draft', 'aria-hidden': 'true',
                        style: {
                          left: Math.min(draftForItem.x0, draftForItem.x1) * 100 + '%',
                          top: Math.min(draftForItem.y0, draftForItem.y1) * 100 + '%',
                          width: Math.abs(draftForItem.x1 - draftForItem.x0) * 100 + '%',
                          height: Math.abs(draftForItem.y1 - draftForItem.y0) * 100 + '%',
                        },
                      })),
                    )
                  : h('div', { className: 'wps-photo-caption' }, t('photos.analyzeFailed', { error: analysis.error || t('error.generic') })),
                ok && h('div', { className: 'wps-photo-caption' }, t('photos.manualHint'))),
              h('div', { className: 'wps-photo-side' },
                h('div', { className: 'wps-photo-name' }, item.name),
                ok && h(React.Fragment, null,
                  h('div', { className: 'wps-photo-meta' }, t('photos.meta', {
                    width: analysis.width, height: analysis.height, format: analysis.format,
                    orientation: analysis.exifOrientation,
                    rotation: t('photos.opt.rotation.' + (analysis.suggestedRotation || 'none')),
                  })),
                  h('div', { className: 'wps-photo-meta' }, t('photos.quality', { sharpness: analysis.sharpnessEstimate, noise: analysis.noiseEstimate })),
                  candidates.length > 0
                    ? h('div', { className: 'wps-photo-meta' }, t('photos.analysisHints', { count: candidates.length }))
                    : h('div', { className: 'wps-photo-meta' }, t('photos.analysisNone')),
                  candidates.length > 0 && h('div', { className: 'wps-cand-list' },
                    candidates.map((candidate, ci) => {
                      const key = item.path + '::' + ci;
                      return h('label', { className: 'wps-cand', key, title: `[${candidate.x}, ${candidate.y}, ${candidate.width}, ${candidate.height}]` },
                        h('input', {
                          type: 'checkbox', checked: !!selected[key], disabled: controlsDisabled,
                          onChange: () => toggleCandidate(key),
                        }),
                        h('span', null, t('photos.candidate', { index: ci + 1, confidence: Number(candidate.confidence).toFixed(2) }),
                          h('span', { className: 'wps-cand-coords' }, ` [${candidate.x},${candidate.y},${candidate.width},${candidate.height}]`)));
                    })),
                  manualRegions.length > 0 && h('div', { className: 'wps-photo-actions' },
                    h('span', { className: 'wps-photo-caption' }, t('photos.manualCount', { count: manualRegions.length })),
                    h('button', {
                      type: 'button', className: 'wps-photo-clear', disabled: controlsDisabled,
                      onClick: () => {
                        setManual((prev) => { const copy = { ...prev }; delete copy[item.path]; return copy; });
                        setManualInputs((prev) => { const copy = { ...prev }; delete copy[item.path]; return copy; });
                      },
                    }, t('photos.clearManual'))),
                  h('details', { className: 'wps-manual-entry' },
                    h('summary', null, t('photos.manualEntry')),
                    h('form', { className: 'wps-manual-fields', noValidate: true, onSubmit: (event) => addTypedRegion(event, item) },
                      ['x', 'y', 'w', 'h'].map((field) => h('label', { className: 'wps-manual-field', key: field },
                        h('span', null, t('photos.field.' + field)),
                        h('input', {
                          className: 'wps-number', type: 'number', min: field === 'w' || field === 'h' ? 4 : 0, max: field === 'x' || field === 'w' ? analysis.width : analysis.height, step: 1,
                          inputMode: 'numeric', disabled: controlsDisabled, value: typedInput[field] === undefined ? '' : typedInput[field],
                          'aria-label': t('photos.manualEntry') + ' ' + t('photos.field.' + field),
                          onChange: (event) => updateManualInput(item.path, field, event.target.value),
                        }))),
                      h('button', { type: 'submit', className: 'wps-btn', disabled: controlsDisabled || !typedValid }, t('photos.addRegion'))))),
                !ok && h('div', { className: 'wps-photo-meta wps-tone-error' }, t('photos.analyzeFailed', { error: analysis.error || t('error.generic') })),
                h('div', { className: 'wps-photo-actions' },
                  h('button', {
                    type: 'button', className: 'wps-photo-clear', disabled: controlsDisabled,
                    'aria-label': t('photos.removeAria') + ' ' + item.name,
                    onClick: () => removePhoto(index),
                  }, t('photos.remove')))));
          })),
        items.length > 0 && h('div', { className: 'wps-photo-settings' },
          h('div', { className: 'wps-photo-settings-title' }, t('photos.settings')),
          h('label', { className: 'wps-field' }, h('span', null, t('photos.rotation')),
            h('select', { className: 'wps-select', value: settings.rotation, disabled: controlsDisabled, onChange: (event) => setSettings((prev) => ({ ...prev, rotation: event.target.value })) },
              ['auto', 'none', 'ccw', 'cw', '180'].map((value) => h('option', { key: value, value }, t('photos.opt.rotation.' + value))))),
          h('label', { className: 'wps-field' }, h('span', null, t('photos.fit')),
            h('select', { className: 'wps-select', value: settings.fit, disabled: controlsDisabled, onChange: (event) => setSettings((prev) => ({ ...prev, fit: event.target.value })) },
              ['cover', 'contain_blur'].map((value) => h('option', { key: value, value }, t('photos.opt.fit.' + value))))),
          h('label', { className: 'wps-field' }, h('span', null, t('photos.focus')),
            h('select', { className: 'wps-select', value: settings.focus, disabled: controlsDisabled, onChange: (event) => setSettings((prev) => ({ ...prev, focus: event.target.value })) },
              ['auto', 'center', 'top', 'bottom', 'left', 'right'].map((value) => h('option', { key: value, value }, t('photos.opt.focus.' + value))))),
          h('label', { className: 'wps-photo-check' },
            h('input', { type: 'checkbox', checked: settings.enhance, disabled: controlsDisabled, onChange: (event) => setSettings((prev) => ({ ...prev, enhance: event.target.checked })) }),
            h('span', null, t('photos.enhanceLabel')))),
        items.length > 0 && h('div', { className: 'wps-photo-footer' },
          h('button', {
            type: 'button', className: 'wps-btn wps-emphasis', disabled: controlsDisabled || !hasReady,
            onClick: () => void importSelected(),
          }, photoBusy === 'import' ? t('busy.import') : t('photos.import', { count: readyCount })),
          h('button', { type: 'button', className: 'wps-btn', disabled: controlsDisabled, onClick: clearAll }, t('photos.clearSelection'))),
        !hasReady && items.length > 0 && h('div', { className: 'wps-photo-caption' }, t('photos.noReady')));
    }

    function WallpaperDock(props) {
      const t = typeof props.t === 'function'
        ? props.t
        : (key, params) => fillTemplate(ZH[key] || key, params);
      const [data, setData] = React.useState(null);
      const [error, setError] = React.useState('');
      const [notice, setNotice] = React.useState(null);
      const [busy, setBusy] = React.useState('');
      const [photoActivity, setPhotoActivity] = React.useState(false);
      const [minutesInput, setMinutesInput] = React.useState('');
      const alive = React.useRef(true);
      const inputInit = React.useRef(false);
      const inputDirty = React.useRef(false);
      const minutesInputRef = React.useRef('');

      function syncMinutesInput(status, force) {
        const rotation = status && status.rotation ? status.rotation : {};
        if (!Number.isInteger(rotation.intervalMinutes)) return;
        const next = String(rotation.intervalMinutes);
        if (force || (!inputDirty.current && (!inputInit.current || minutesInputRef.current !== next))) {
          inputInit.current = true;
          inputDirty.current = false;
          minutesInputRef.current = next;
          setMinutesInput(next);
        }
      }

      const refresh = React.useCallback(async (silent) => {
        try {
          const response = await fetch(API + '/status', { cache: 'no-store' });
          let body = null;
          try { body = await response.json(); } catch { /* non-JSON error response */ }
          if (!response.ok || !body || body.ok !== true || !body.status) {
            throw new Error(body && body.error ? body.error : 'HTTP ' + response.status);
          }
          if (!alive.current) return;
          setData(body.status);
          setError('');
          syncMinutesInput(body.status, false);
        } catch (reason) {
          if (!alive.current) return;
          const message = String(reason && reason.message ? reason.message : reason);
          if (!silent) setError(message);
          else setError((old) => old || message);
        }
      }, []);

      React.useEffect(() => {
        alive.current = true;
        void refresh(false);
        const timer = setInterval(() => { void refresh(true); }, 20000);
        return () => {
          alive.current = false;
          clearInterval(timer);
        };
      }, [refresh]);

      React.useEffect(() => {
        if (!busy && !photoActivity) return undefined;
        const timer = setTimeout(() => {
          const dialog = props.dialogRef && props.dialogRef.current;
          if (dialog && !dialog.contains(document.activeElement)) dialog.focus();
        }, 0);
        return () => clearTimeout(timer);
      }, [busy, photoActivity]);

      async function act(action, extra) {
        if (busy) return null;
        setBusy(action);
        setNotice(null);
        try {
          const response = await fetch(API + '/action', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            cache: 'no-store',
            body: JSON.stringify(Object.assign({ action }, extra || {})),
          });
          let body = null;
          try { body = await response.json(); } catch { /* non-JSON error response */ }
          if (!alive.current) return null;
          if (!response.ok || !body) {
            setNotice({ tone: 'error', textKey: 'error.http', params: { status: response.status } });
            return null;
          }
          if (body.status) {
            setData(body.status);
            syncMinutesInput(body.status, action === 'interval' && body.ok === true);
          }
          if (body.ok) {
            setError('');
            if (action === 'refresh' && body.status && body.status.rotation && body.status.rotation.statusKnown === false) {
              setNotice({ tone: 'error', textKey: 'service.warning', params: { detail: body.status.rotation.error || t('status.unknown') } });
            } else if (typeof body.code === 'string' && MESSAGE_KEYS[body.code]) {
              setNotice({ tone: 'ok', code: body.code, params: messageParams(body) });
            } else {
              setNotice({ tone: 'ok', text: body.message || t('error.generic') });
            }
          } else {
            setNotice(errorNotice(body, t));
          }
          return body;
        } catch (reason) {
          if (alive.current) {
            setNotice({ tone: 'error', textKey: 'error.network', params: { detail: String(reason && reason.message ? reason.message : reason) } });
          }
          return null;
        } finally {
          if (alive.current) setBusy('');
        }
      }

      function noticeText(item) {
        if (!item) return '';
        if (item.textKey) return t(item.textKey, item.params || {});
        if (item.code && MESSAGE_KEYS[item.code]) return t(MESSAGE_KEYS[item.code], item.params || {});
        return item.text || '';
      }

      function applyCustom(event) {
        event.preventDefault();
        const n = Number(minutesInput);
        if (!Number.isInteger(n) || n < 1 || n > 1440) {
          setNotice({ tone: 'error', textKey: 'interval.customInvalid' });
          return;
        }
        void act('interval', { minutes: n });
      }

      if (!data) {
        return h(React.Fragment, null,
          h('style', null, CSS),
          h('section', { className: 'wps-root', role: 'dialog', 'aria-modal': 'true', 'aria-label': t('dialog.subtitle'), tabIndex: -1, ref: props.dialogRef },
            h('div', { className: 'wps-bar' },
              h('div', { className: 'wps-title' }, h(ImageGlyph, { size: 18 }), h('span', null, t('app.title'))),
              h('div', { className: 'wps-actions' },
                h('button', { type: 'button', className: 'wps-btn wps-icon-btn', title: t('action.close'), 'aria-label': t('action.close'), ref: props.closeRef, onClick: props.onClose },
                  h(Svg, { size: 16 }, h('path', { d: 'M6 6l12 12M18 6L6 18' }))))),
            error
              ? h('div', { className: 'wps-notice', role: 'alert' },
                  h('span', { className: 'wps-notice-text wps-tone-error' }, t('error.statusLoad', { detail: error })),
                  h('button', { type: 'button', className: 'wps-linkbtn', onClick: () => void refresh(false) }, t('action.retry')))
              : h('div', { className: 'wps-loading', 'aria-busy': 'true' }, t('loading'))));
      }

      const images = Array.isArray(data.images) ? data.images : [];
      const rotation = data.rotation || {};
      const current = data.current || {};
      const statusKnown = rotation.statusKnown !== false;
      const installed = statusKnown && rotation.installed === true;
      const enabled = statusKnown && rotation.enabled === true;
      const intervalKnown = statusKnown && rotation.intervalKnown !== false && Number.isFinite(Number(rotation.intervalMinutes));
      const interval = Number(rotation.intervalMinutes) || 0;
      const currentIndex = current.inLibrary && Number.isInteger(current.index) ? current.index : -1;
      const priorityQueue = Array.isArray(rotation.priorityQueue) ? rotation.priorityQueue : [];
      const serviceWarning = error || rotation.error || '';
      const banner = notice || (serviceWarning ? { tone: 'error', textKey: 'service.warning', params: { detail: serviceWarning } } : null);
      const controlsLocked = !!busy || photoActivity;
      const statusKey = !statusKnown
        ? 'status.unknown'
        : enabled
          ? (rotation.healthy ? 'status.running' : 'status.check')
          : installed ? 'status.paused' : 'status.notEnabled';
      const statusTone = !statusKnown ? 'error' : enabled ? (rotation.healthy ? 'ok' : 'warn') : installed ? 'idle' : 'warn';
      const toggleKey = enabled ? 'action.pause' : installed ? 'action.resume' : 'action.enable';
      const nextLabel = statusKnown && rotation.nextRunTime ? formatTime(rotation.nextRunTime) : '';
      const lastLabel = statusKnown && rotation.lastRunTime ? formatTime(rotation.lastRunTime) : '';

      let subLine;
      if (!statusKnown) {
        subLine = t('section.unknownSub');
      } else if (installed) {
        if (enabled) subLine = nextLabel ? t('section.subNext', { time: nextLabel }) : t('section.subNoNext');
        else subLine = t('section.subPaused');
      } else {
        subLine = t('section.subNotInstalled');
      }
      if (statusKnown && rotation.lastTaskResult !== null && rotation.lastTaskResult !== undefined && ![0, 267011].includes(rotation.lastTaskResult)) {
        subLine += ' · ' + t('section.taskFailed', { code: rotation.lastTaskResult });
      }

      const summaryCurrent = current.name
        ? (statusKnown && current.inLibrary
            ? t('summary.current', { index: padded(current.index), name: shortName(current.name) })
            : t('summary.outsideLibrary', { name: current.name }))
        : t('summary.noCurrent');

      return h(React.Fragment, null,
        h('style', null, CSS),
        h('section', { className: 'wps-root', role: 'dialog', 'aria-modal': 'true', 'aria-label': t('dialog.subtitle'), tabIndex: -1, ref: props.dialogRef, 'aria-busy': controlsLocked ? 'true' : undefined },
          h('div', { className: 'wps-bar' },
            h('div', { className: 'wps-title' }, h(ImageGlyph, { size: 18 }), h('span', null, t('app.title'))),
            h('div', { className: 'wps-summary' },
              h('span', { className: 'wps-status wps-tone-' + statusTone }, h('span', { className: 'wps-dot', 'aria-hidden': 'true' }), t(statusKey)),
              h('span', { className: 'wps-sep', 'aria-hidden': 'true' }, '·'),
              statusKnown
                ? h(React.Fragment, null,
                    h('span', null, intervalKnown ? t('summary.every', { minutes: interval }) : t('summary.intervalUnknown')),
                    h('span', { className: 'wps-sep', 'aria-hidden': 'true' }, '·'),
                    h('span', { className: 'wps-current-name', title: current.name || t('summary.noCurrent') }, summaryCurrent))
                : h('span', { className: 'wps-current-name' }, t('summary.unknownShort'))),
            h('div', { className: 'wps-actions' },
              h('button', { type: 'button', className: 'wps-btn wps-icon-btn', title: t('action.previous'), 'aria-label': t('action.previous'), disabled: controlsLocked || !statusKnown || images.length === 0, onClick: () => void act('previous') },
                h(Svg, null, h('path', { d: 'M14.5 6l-6 6 6 6' }))),
              h('button', { type: 'button', className: 'wps-btn wps-icon-btn', title: t('action.next'), 'aria-label': t('action.next'), disabled: controlsLocked || !statusKnown || images.length === 0, onClick: () => void act('next') },
                h(Svg, null, h('path', { d: 'M9.5 6l6 6-6 6' }))),
              statusKnown
                ? h('button', { type: 'button', className: 'wps-btn wps-emphasis', disabled: controlsLocked, onClick: () => void act(enabled ? 'pause' : 'resume') },
                    busy === 'pause' || busy === 'resume' ? t('action.busy') : t(toggleKey))
                : h('button', { type: 'button', className: 'wps-btn wps-emphasis', disabled: controlsLocked, onClick: () => void act('refresh') },
                    busy === 'refresh' ? t('action.refreshing') : t('action.retry')),
              props.onOpenRecommend && h('button', { type: 'button', className: 'wps-btn wps-rec-primary', disabled: controlsLocked, title: t('rec.title'), onClick: props.onOpenRecommend },
                h(SparklesGlyph, { size: 14 }), h('span', null, t('rec.open'))),
              h('button', { type: 'button', className: 'wps-btn wps-icon-btn', title: t('action.close'), 'aria-label': t('action.close'), ref: props.closeRef, onClick: props.onClose },
                h(Svg, { size: 16 }, h('path', { d: 'M6 6l12 12M18 6L6 18' }))),
            ),
          ),
          busy && h('div', { className: 'wps-busy', role: 'status', 'aria-live': 'polite' }, t(BUSY_KEYS[busy] || 'action.busy')),
          banner && h('div', { className: 'wps-notice', role: banner.tone === 'error' ? 'alert' : 'status', 'aria-live': 'polite', 'aria-label': t('notice.aria') },
            h('span', { className: 'wps-notice-text ' + (banner.tone === 'error' ? 'wps-tone-error' : '') }, noticeText(banner)),
            notice && h('button', { type: 'button', className: 'wps-dismiss', 'aria-label': t('action.dismiss'), title: t('action.dismiss'), onClick: () => setNotice(null) }, '×'),
          ),
          h('div', { className: 'wps-panel', id: 'wps-library-panel' },
            h('div', { className: 'wps-overview' },
              h('div', { className: 'wps-cover' },
                statusKnown && current.inLibrary && current.name
                  ? h('img', { src: imageUrl(current.name), alt: t('section.currentAria', { name: current.name }), draggable: false })
                  : h(ImageGlyph, { size: 26 })),
              h('div', { className: 'wps-meta' },
                h('div', { className: 'wps-kicker' }, t('section.current')),
                h('div', { className: 'wps-name' }, statusKnown ? (current.name || t('section.unknownCurrent')) : t('section.unknownCurrent')),
                h('div', { className: 'wps-sub' }, subLine),
                priorityQueue.length > 0 && h('div', { className: 'wps-priority-line' }, t('priority.line', { count: priorityQueue.length })),
                h('div', { className: 'wps-path', title: data.libraryDir }, h('span', null, t('section.library')), h('span', null, data.libraryDir || '')),
              ),
            ),
            h(PhotoImporter, { t, act, busy: controlsLocked, onActivity: (active) => { if (alive.current) setPhotoActivity(Boolean(active)); } }),
            statusKnown && h('div', { className: 'wps-interval' },
              h('span', { className: 'wps-label' }, t('section.interval')),
              h('div', { className: 'wps-chips', role: 'group', 'aria-label': t('section.presetsAria') },
                PRESETS.map((minutes) => h('button', {
                  type: 'button', key: minutes,
                  className: 'wps-chip' + (intervalKnown && interval === minutes ? ' is-active' : ''),
                  'aria-pressed': intervalKnown && interval === minutes ? 'true' : 'false',
                  disabled: controlsLocked,
                  onClick: () => void act('interval', { minutes }),
                }, t('summary.every', { minutes }))),
              ),
              h('form', { className: 'wps-custom', noValidate: true, onSubmit: applyCustom },
                h('label', { htmlFor: 'wps-custom-minutes' }, t('section.custom')),
                h('input', {
                  id: 'wps-custom-minutes', className: 'wps-input', type: 'number', min: 1, max: 1440, step: 1,
                  inputMode: 'numeric', value: minutesInput, 'aria-label': t('section.customAria'), disabled: controlsLocked,
                  onChange: (event) => {
                    const value = event.target.value;
                    inputDirty.current = true;
                    minutesInputRef.current = value;
                    setMinutesInput(value);
                  },
                }),
                h('span', null, t('section.minutes')),
                h('button', { type: 'submit', className: 'wps-btn', disabled: controlsLocked || !minutesInput || (intervalKnown && Number(minutesInput) === interval) }, t('action.apply')),
              ),
            ),
            h('div', { className: 'wps-gallery-head' },
              h('span', null, t('section.gallery')),
              h('span', null, t('section.galleryCount', { count: images.length })),
              h('button', { type: 'button', className: 'wps-btn', disabled: controlsLocked, onClick: () => void act('refresh') }, busy === 'refresh' ? t('action.refreshing') : t('action.refresh')),
            ),
            images.length > 0
              ? h('div', { className: 'wps-gallery', role: 'group', 'aria-label': t('section.galleryAria') },
                  images.map((name, index) => {
                    const priority = priorityQueue.includes(name);
                    return h('button', {
                      type: 'button', key: name,
                      className: 'wps-thumb' + (index === currentIndex ? ' is-current' : '') + (priority ? ' is-priority' : ''),
                      'aria-current': index === currentIndex ? 'true' : undefined,
                      'aria-label': t(priority ? 'priority.aria' : (index === currentIndex ? 'thumb.current' : 'thumb.select'), { name }),
                      title: name,
                      disabled: controlsLocked || !statusKnown,
                      onClick: () => void act('select', { name }),
                    },
                    h('img', { src: imageUrl(name), alt: '', loading: 'lazy', draggable: false }),
                    priority && h('span', { className: 'wps-priority-badge' }, t('priority.badge')),
                    h('span', { className: 'wps-thumb-caption' }, t('summary.current', { index: padded(index), name: shortName(name) })));
                  }))
              : h('div', { className: 'wps-empty' }, t('empty')),
            h('div', { className: 'wps-import-hint' }, t('import.hint')),
          ),
        ),
      );
    }

    // Shared only inside this plugin instance. The sidebar button opens one
    // frame-wide dialog; no composer row exists unless the user opens it.
    let panelMode = null;
    const panelWatchers = new Set();
    function setPanelMode(next) {
      const value = next === 'manage' || next === 'recommend' ? next : null;
      if (panelMode === value) return;
      panelMode = value;
      for (const watcher of [...panelWatchers]) watcher();
    }
    function setPanelOpen(next) { setPanelMode(next ? 'manage' : null); }
    function setRecommendOpen(next) { setPanelMode(next ? 'recommend' : null); }
    function usePanelMode() {
      const [mode, setMode] = React.useState(panelMode);
      React.useEffect(() => {
        const update = () => setMode(panelMode);
        panelWatchers.add(update);
        update();
        return () => { panelWatchers.delete(update); };
      }, []);
      return mode;
    }
    function usePanelOpen() { return usePanelMode() === 'manage'; }

    function WallpaperLauncher(props) {
      const t = typeof props.t === 'function'
        ? props.t
        : (key, params) => fillTemplate(EN[key] || key, params);
      const open = usePanelOpen();
      return h('button', {
        type: 'button',
        className: 'wps-launcher',
        title: t('launcher.title'),
        'aria-label': t('launcher.aria'),
        'aria-haspopup': 'dialog',
        'aria-expanded': open ? 'true' : 'false',
        onClick: () => setPanelOpen(!open),
      }, h(ImageGlyph, { size: 18 }));
    }

    function WallpaperOverlay(props) {
      const t = typeof props.t === 'function'
        ? props.t
        : (key, params) => fillTemplate(EN[key] || key, params);
      const open = usePanelOpen();
      const dialogRef = React.useRef(null);
      const closeRef = React.useRef(null);

      React.useEffect(() => {
        if (!open) return undefined;
        const previous = document.activeElement;
        const onKeyDown = (event) => {
          if (event.key === 'Escape') {
            event.preventDefault();
            event.stopPropagation();
            setPanelOpen(false);
            return;
          }
          if (event.key !== 'Tab') return;
          const dialog = dialogRef.current;
          if (!dialog) return;
          const nodes = Array.from(dialog.querySelectorAll('button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), summary, a[href], [tabindex]:not([tabindex="-1"])'))
            .filter((node) => node.offsetParent !== null);
          if (nodes.length === 0) {
            event.preventDefault();
            dialog.focus();
            return;
          }
          const first = nodes[0];
          const last = nodes[nodes.length - 1];
          const active = document.activeElement;
          if (!nodes.includes(active)) {
            event.preventDefault();
            (event.shiftKey ? last : first).focus();
          } else if (event.shiftKey && active === first) {
            event.preventDefault();
            last.focus();
          } else if (!event.shiftKey && active === last) {
            event.preventDefault();
            first.focus();
          }
        };
        const onFocusIn = (event) => {
          const dialog = dialogRef.current;
          if (dialog && !dialog.contains(event.target)) {
            const target = closeRef.current || dialog;
            if (target && typeof target.focus === 'function') target.focus();
          }
        };
        window.addEventListener('keydown', onKeyDown, true);
        document.addEventListener('focusin', onFocusIn, true);
        const timer = setTimeout(() => {
          const target = dialogRef.current;
          if (target && typeof target.focus === 'function') target.focus();
        }, 30);
        return () => {
          clearTimeout(timer);
          window.removeEventListener('keydown', onKeyDown, true);
          document.removeEventListener('focusin', onFocusIn, true);
          if (previous && previous.isConnected && typeof previous.focus === 'function') {
            try { previous.focus(); } catch { /* launcher may have unmounted */ }
          }
        };
      }, [open]);

      if (!open) return null;
      return h('div', {
        className: 'wps-backdrop',
        onMouseDown: (event) => { if (event.target === event.currentTarget) setPanelOpen(false); },
      }, h(WallpaperDock, {
        t,
        onClose: () => setPanelOpen(false),
        onOpenRecommend: () => setPanelMode('recommend'),
        dialogRef,
        closeRef,
      }));
    }

    function RecommendationLauncher(props) {
      const t = typeof props.t === 'function'
        ? props.t
        : (key, params) => fillTemplate(EN[key] || key, params);
      const open = usePanelMode() === 'recommend';
      return h('button', {
        type: 'button',
        className: 'wps-launcher wps-rec-launcher',
        title: t('rec.launcherTitle'),
        'aria-label': t('rec.launcherAria'),
        'aria-haspopup': 'dialog',
        'aria-expanded': open ? 'true' : 'false',
        onClick: () => setRecommendOpen(!open),
      }, h(SparklesGlyph, { size: 18 }));
    }

    function RecommendationOverlay(props) {
      const t = typeof props.t === 'function'
        ? props.t
        : (key, params) => fillTemplate(EN[key] || key, params);
      const open = usePanelMode() === 'recommend';
      const [data, setData] = React.useState(null);
      const [loading, setLoading] = React.useState(false);
      const [error, setError] = React.useState('');
      const [notice, setNotice] = React.useState(null);
      const [busy, setBusy] = React.useState('');
      const [desktopBusy, setDesktopBusy] = React.useState('');
      const [pendingApplyId, setPendingApplyId] = React.useState('');
      const [previewId, setPreviewId] = React.useState(null);
      const [askPrevious, setAskPrevious] = React.useState(null);
      const [nowTick, setNowTick] = React.useState(() => Date.now());
      const dialogRef = React.useRef(null);
      const closeRef = React.useRef(null);
      const lightboxRef = React.useRef(null);
      const askRef = React.useRef(null);
      const previewTriggerRef = React.useRef(null);
      const askTriggerRef = React.useRef(null);
      const previewOpenedAtRef = React.useRef(0);
      const seenOutcomeRef = React.useRef('');
      const actionErrorRef = React.useRef(false);

      const refreshStatus = React.useCallback(async () => {
        try {
          const response = await fetch(API + '/recommend/status', { cache: 'no-store' });
          let body = null;
          try { body = await response.json(); } catch { /* non-JSON error */ }
          if (!response.ok || !body || body.ok !== true || !body.recommendation) {
            throw new Error((body && body.error) || 'HTTP ' + response.status);
          }
          setData(body.recommendation);
          if (!actionErrorRef.current) setError('');
        } catch (reason) {
          if (!actionErrorRef.current) setError(t('rec.error', { detail: String(reason && reason.message ? reason.message : reason) }));
        } finally {
          setLoading(false);
        }
      }, [t]);

      React.useEffect(() => {
        if (!open) {
          setPreviewId(null);
          setAskPrevious(null);
          return undefined;
        }
        setNowTick(Date.now());
        setLoading(true);
        actionErrorRef.current = false;
        void refreshStatus();
        return undefined;
      }, [open]);

      const progress = data && data.progress ? data.progress : null;
      const generating = busy === 'recommend_build' || Boolean(progress);
      React.useEffect(() => {
        if (!open || !generating) return undefined;
        const timer = setInterval(() => { void refreshStatus(); }, 900);
        return () => clearInterval(timer);
      }, [open, generating, refreshStatus]);

      React.useEffect(() => {
        if (!busy || previewId) return undefined;
        const timer = setTimeout(() => {
          const dialog = dialogRef.current;
          if (dialog && !dialog.contains(document.activeElement)) dialog.focus();
        }, 0);
        return () => clearTimeout(timer);
      }, [busy, previewId]);

      const activeDesktop = data && data.desktop ? data.desktop : null;
      React.useEffect(() => {
        if (!open || !activeDesktop?.active || !activeDesktop.expiresAt) return undefined;
        const timer = setInterval(() => {
          const now = Date.now();
          setNowTick(now);
          const expires = Date.parse(activeDesktop.expiresAt);
          if (Number.isFinite(expires) && now >= expires) void refreshStatus();
        }, 1000);
        return () => clearInterval(timer);
      }, [open, activeDesktop?.active, activeDesktop?.expiresAt, activeDesktop?.token, refreshStatus]);

      React.useEffect(() => {
        if (!open) return;
        const outcome = data?.desktop?.lastOutcome;
        if (!outcome?.token || seenOutcomeRef.current === outcome.token) return;
        seenOutcomeRef.current = outcome.token;
        if (outcome.type === 'admitted') {
          setNotice({
            tone: outcome.warning ? 'warn' : 'ok',
            text: t(outcome.warning ? 'rec.expiredAdmittedWarning' : 'rec.expiredAdmitted', {
              title: outcome.candidate?.title || '',
              outputName: outcome.outputName || '',
              nextName: outcome.nextName || '',
              detail: outcome.warning || '',
            }),
          });
        }
      }, [open, data?.desktop?.lastOutcome?.token, t]);

      React.useEffect(() => {
        if (askPrevious && data && !data.desktop?.active) setAskPrevious(null);
      }, [askPrevious, data]);

      React.useEffect(() => {
        if (!open) return undefined;
        const previous = document.activeElement;
        const timer = setTimeout(() => {
          const dialog = dialogRef.current;
          if (dialog && !previewId && typeof dialog.focus === 'function') dialog.focus();
        }, 30);
        return () => {
          clearTimeout(timer);
          if (previous && previous.isConnected && typeof previous.focus === 'function') {
            try { previous.focus(); } catch { /* launcher gone */ }
          }
        };
      }, [open]);

      React.useEffect(() => {
        if (!open) return undefined;
        const isLightbox = Boolean(previewId);
        const isAsk = Boolean(askPrevious);
        const activeDialog = () => (isAsk ? askRef.current : (isLightbox ? lightboxRef.current : dialogRef.current));
        const onKeyDown = (event) => {
          if (event.key === 'Escape') {
            event.preventDefault();
            event.stopPropagation();
            if (isAsk) setAskPrevious(null);
            else if (isLightbox) setPreviewId(null);
            else setRecommendOpen(false);
            return;
          }
          if (event.key !== 'Tab') return;
          const dialog = activeDialog();
          if (!dialog) return;
          const nodes = Array.from(dialog.querySelectorAll('button:not([disabled]), select:not([disabled]), input:not([disabled]), summary, a[href]'))
            .filter((node) => node.offsetParent !== null);
          if (nodes.length === 0) {
            event.preventDefault();
            dialog.focus();
            return;
          }
          const first = nodes[0];
          const last = nodes[nodes.length - 1];
          const active = document.activeElement;
          if (!nodes.includes(active)) {
            event.preventDefault();
            (event.shiftKey ? last : first).focus();
          } else if (event.shiftKey && active === first) {
            event.preventDefault();
            last.focus();
          } else if (!event.shiftKey && active === last) {
            event.preventDefault();
            first.focus();
          }
        };
        const onFocusIn = (event) => {
          const dialog = activeDialog();
          if (dialog && !dialog.contains(event.target)) {
            const target = isAsk || isLightbox ? dialog : (closeRef.current || dialog);
            if (target && typeof target.focus === 'function') target.focus();
          }
        };
        window.addEventListener('keydown', onKeyDown, true);
        document.addEventListener('focusin', onFocusIn, true);
        const timer = setTimeout(() => {
          const target = activeDialog();
          if (target && typeof target.focus === 'function') target.focus();
        }, 30);
        return () => {
          clearTimeout(timer);
          window.removeEventListener('keydown', onKeyDown, true);
          document.removeEventListener('focusin', onFocusIn, true);
        };
      }, [open, previewId, askPrevious, busy, desktopBusy]);

      React.useEffect(() => {
        if (!open || !askPrevious) return undefined;
        const trigger = askTriggerRef.current;
        return () => {
          if (trigger && trigger.isConnected && typeof trigger.focus === 'function') {
            try { trigger.focus(); } catch { /* the trigger may be disabled after applying */ }
          }
        };
      }, [open, askPrevious]);

      React.useEffect(() => {
        if (!open || !previewId) return undefined;
        const trigger = previewTriggerRef.current;
        return () => {
          const dialog = dialogRef.current;
          const target = trigger && trigger.isConnected && dialog && dialog.contains(trigger) ? trigger : dialog;
          if (target && target.isConnected && typeof target.focus === 'function') {
            try { target.focus(); } catch { /* the dialog is closing */ }
          }
        };
      }, [open, previewId]);

      async function runRec(action) {
        if (busy) return;
        setBusy(action);
        setNotice(null);
        setError('');
        actionErrorRef.current = false;
        try {
          const response = await fetch(API + '/action', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            cache: 'no-store',
            body: JSON.stringify({ action }),
          });
          let body = null;
          try { body = await response.json(); } catch { /* non-JSON error */ }
          if (!response.ok || !body) throw new Error(body && body.error ? body.error : 'HTTP ' + response.status);
          if (body.recommendation) {
            setData((previous) => ({
              ...body.recommendation,
              desktop: body.recommendation.desktop !== undefined ? body.recommendation.desktop : ((previous && previous.desktop) || null),
            }));
            setLoading(false);
          }
          if (body.ok) {
            setNotice({ tone: 'ok', text: t(action === 'recommend_refresh' ? 'rec.refreshed' : 'rec.built') });
          } else if (body.code === 'error.recommend.needMore') {
            actionErrorRef.current = true;
            setError(t('rec.errorNeedMore'));
          } else if (body.code === 'error.recommend.busy') {
            actionErrorRef.current = true;
            setError(t('rec.errorBusy'));
          } else {
            actionErrorRef.current = true;
            setError(t('rec.error', { detail: body.error || t('error.generic') }));
          }
        } catch (reason) {
          actionErrorRef.current = true;
          setError(t('rec.error', { detail: String(reason && reason.message ? reason.message : reason) }));
        } finally {
          setBusy('');
          void refreshStatus();
        }
      }

      function openPreview(item, event) {
        previewTriggerRef.current = event && event.currentTarget ? event.currentTarget : null;
        previewOpenedAtRef.current = Date.now();
        setPreviewId(item.id);
      }

      function requestApply(item, event) {
        if (desktopBusy || busy || generating) return;
        askTriggerRef.current = event && event.currentTarget ? event.currentTarget : null;
        const session = data && data.desktop ? data.desktop : null;
        if (session?.active && session.candidate && session.candidate.id !== item.id && !session.admittedName) {
          setNotice(null);
          setError('');
          actionErrorRef.current = false;
          setAskPrevious({ current: session.candidate, next: item, expiresAt: session.expiresAt });
          return;
        }
        void runDesktop('recommend_apply', { id: item.id, title: item.title });
      }

      function confirmPrevious(decision) {
        if (!askPrevious || desktopBusy) return;
        const asked = askPrevious;
        setAskPrevious(null);
        void runDesktop('recommend_apply', {
          id: asked.next.id,
          title: asked.next.title,
          previousTitle: asked.current.title,
          previousDecision: decision,
        });
      }

      async function runDesktop(action, extra = {}) {
        if (desktopBusy) return;
        if (action === 'recommend_apply' && busy) return;
        const itemTitle = extra.title || '';
        setDesktopBusy(action);
        setPendingApplyId(action === 'recommend_apply' ? extra.id : '');
        setNotice(null);
        setError('');
        actionErrorRef.current = false;
        try {
          const response = await fetch(API + '/action', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            cache: 'no-store',
            body: JSON.stringify({
              action,
              ...(action === 'recommend_apply' ? { id: extra.id } : {}),
              ...(action === 'recommend_apply' && extra.previousDecision ? { previousDecision: extra.previousDecision } : {}),
            }),
          });
          let body = null;
          try { body = await response.json(); } catch { /* non-JSON error */ }
          if (!response.ok || !body) throw new Error(body && body.error ? body.error : 'HTTP ' + response.status);
          if (body.recommendation) {
            setData(body.recommendation);
            setLoading(false);
          }
          if (body.ok) {
            if (action === 'recommend_apply') {
              const newTitle = itemTitle || (body.recommendation && body.recommendation.desktop && body.recommendation.desktop.candidate && body.recommendation.desktop.candidate.title) || '';
              if (body.admittedPreviousName && extra.previousDecision === 'admit') {
                setNotice({ tone: 'ok', text: t('rec.appliedAfterAdmit', { previous: extra.previousTitle || '', outputName: body.admittedPreviousName, title: newTitle }) });
              } else {
                const held = Boolean(body.recommendation && body.recommendation.desktop && body.recommendation.desktop.taskPausedByPreview);
                setNotice({ tone: 'ok', text: t(held ? 'rec.appliedNotice' : 'rec.appliedNoticeNoHold', { title: newTitle }) });
              }
            } else if (body.code === 'preview.expiredAdmitted') {
              const out = body.admission || {};
              setNotice({ tone: out.warning ? 'warn' : 'ok', text: t(out.warning ? 'rec.expiredAdmittedWarning' : 'rec.expiredAdmitted', { title: out.candidate?.title || '', outputName: out.outputName || '', nextName: out.nextName || '', detail: out.warning || '' }) });
            } else if (body.code === 'preview.undoneWithWarning') {
              setNotice({ tone: 'warn', text: t('rec.undoWarning', { detail: body.warning || '' }) });
            } else {
              setNotice({ tone: 'ok', text: t(body.taskRestored ? 'rec.undoneTaskRestored' : 'rec.undone') });
            }
          } else {
            const errorKeys = {
              'error.preview.notFound': 'rec.errNotFound',
              'error.preview.noWallpaper': 'rec.errNoWallpaper',
              'error.preview.none': 'rec.errNone',
              'error.preview.beforeMissing': 'rec.errBeforeMissing',
              'error.preview.stale': 'rec.errStale',
              'error.preview.unavailable': 'rec.errUnavailable',
              'error.preview.decisionRequired': 'rec.errDecisionRequired',
              'error.preview.libraryFull': 'rec.errLibraryFull',
            };
            if (body.code === 'error.preview.decisionRequired' && body.pendingDecision?.current && body.pendingDecision?.next) {
              const nextItem = (body.recommendation?.recommended || []).find((item) => item.id === body.pendingDecision.next.id) || { ...body.pendingDecision.next, title: body.pendingDecision.next.title || '' };
              askTriggerRef.current = null;
              setAskPrevious({ current: body.pendingDecision.current, next: nextItem, expiresAt: body.pendingDecision.expiresAt });
              return;
            }
            actionErrorRef.current = true;
            const mapped = errorKeys[body.code];
            setError(mapped ? t(mapped) : t('rec.error', { detail: body.error || t('error.generic') }));
          }
        } catch (reason) {
          actionErrorRef.current = true;
          setError(t('rec.error', { detail: String(reason && reason.message ? reason.message : reason) }));
        } finally {
          setDesktopBusy('');
          setPendingApplyId('');
          void refreshStatus();
        }
      }

      if (!open) return null;
      const lang = ((typeof document !== 'undefined' && document.documentElement.lang) || (typeof navigator !== 'undefined' && navigator.language) || 'zh').toLowerCase();
      const eligible = Boolean(data && data.eligible);
      const ready = Boolean(data && data.ready);
      const progressLabel = (() => {
        const p = progress || { phase: 'prepare', current: 0, total: 0 };
        const phaseKey = 'rec.progress.' + p.phase;
        const candidates = ['prepare', 'analyze', 'search', 'download', 'process', 'done'];
        const key = 'rec.progress.' + (candidates.includes(p.phase) ? p.phase : 'prepare');
        return t(key, { current: p.current || 0, total: p.total || 0, query: p.query || '', queueLeft: p.found ?? '…' });
      })();
      let progressPercent = 2;
      if (progress) {
        if (progress.phase === 'analyze') progressPercent = 4;
        else if (progress.phase === 'search' && Number(progress.total) > 0) {
          progressPercent = 5 + Math.round(Math.min(1, Number(progress.current) / Number(progress.total)) * 10);
        } else if (['download', 'process'].includes(progress.phase) && Number(progress.total) > 0) {
          progressPercent = 15 + Math.round(Math.min(1, Number(progress.current) / Number(progress.total)) * 85);
        } else if (progress.phase === 'done') progressPercent = 100;
      }
      const persistedError = !generating && data && data.lastRun && data.lastRun.ok === false
        ? t('rec.error', { detail: data.lastRun.error || '' })
        : '';
      const shownError = error || persistedError;
      const analysis = ready && data.analysis ? data.analysis : null;
      const palette = analysis && analysis.style && Array.isArray(analysis.style.palette) ? analysis.style.palette : [];
      const desktop = data && data.desktop ? data.desktop : null;
      const previewItem = previewId && ready && Array.isArray(data.recommended)
        ? data.recommended.find((item) => item.id === previewId) || null
        : null;
      const desktopLocked = Boolean(desktopBusy || busy);
      const previewIsActive = Boolean(previewItem && desktop && desktop.active && desktop.candidate && desktop.candidate.id === previewItem.id);
      const previewApplying = Boolean(previewItem && desktopBusy === 'recommend_apply' && pendingApplyId === previewItem.id);
      const trialExpiresMs = desktop?.active && desktop.expiresAt ? Date.parse(desktop.expiresAt) : NaN;
      const trialRemainingSeconds = Number.isFinite(trialExpiresMs)
        ? Math.max(0, Math.ceil((trialExpiresMs - nowTick) / 1000))
        : Math.max(0, Number(desktop?.remainingSeconds) || 0);
      const trialCountdown = formatCountdown(trialRemainingSeconds);
      const trialDue = Boolean(desktop?.active && (trialRemainingSeconds <= 0 || desktop.overdue));

      return h(React.Fragment, null,
        h('style', null, CSS),
        h('div', {
          className: 'wps-backdrop',
          onMouseDown: (event) => { if (event.target === event.currentTarget) setRecommendOpen(false); },
        },
        h('section', {
          className: 'wps-root wps-rec-root',
          role: 'dialog', 'aria-modal': 'true', 'aria-label': t('rec.title'), tabIndex: -1,
          ref: dialogRef, 'aria-busy': busy || desktopBusy || progress || loading ? 'true' : undefined,
        },
        h('div', { className: 'wps-bar' },
          h('div', { className: 'wps-title' }, h(SparklesGlyph, { size: 18 }), h('span', null, t('rec.title'))),
          h('div', { className: 'wps-actions' },
            ready && h('button', {
              type: 'button', className: 'wps-btn wps-emphasis',
              title: t('rec.refreshAria'), 'aria-label': t('rec.refreshAria'),
              disabled: !!busy || !!desktopBusy || generating,
              onClick: () => void runRec('recommend_refresh'),
            }, h(RefreshGlyph, { size: 14 }), h('span', null, busy === 'recommend_refresh' ? t('rec.refreshing') : t('rec.refresh'))),
            h('button', {
              type: 'button', className: 'wps-btn wps-icon-btn', title: t('action.close'), 'aria-label': t('action.close'),
              ref: closeRef, onClick: () => setRecommendOpen(false),
            }, h(Svg, { size: 16 }, h('path', { d: 'M6 6l12 12M18 6L6 18' }))),
          ),
        ),
        desktop && (desktop.active || desktop.stale) && h('div', {
          className: 'wps-rec-previewbar' + (desktop.stale ? ' is-stale' : ''),
          role: 'status', 'aria-live': 'polite',
        },
          h('div', { className: 'wps-rec-previewbar-info' },
            desktop.active
              ? h('div', { className: 'wps-rec-previewbar-title' },
                  h('span', { className: 'wps-rec-previewbar-label' }, h(SparklesGlyph, { size: 13 }), t('rec.previewbarApplied')),
                  h('span', { className: 'wps-rec-countdown' + (trialDue ? ' is-due' : '') }, trialDue ? t('rec.previewbarDue') : t('rec.previewbarCountdown', { time: trialCountdown })),
                  h('span', null, (desktop.candidate && (desktop.candidate.title || desktop.candidate.id)) || ''))
              : h('div', { className: 'wps-rec-previewbar-title' }, t('rec.previewbarStale')),
            desktop.active && h('div', { className: 'wps-rec-previewbar-sub' }, t('rec.previewbarRestore', { name: desktop.beforeName || '' })),
            desktop.active && h('div', { className: 'wps-rec-previewbar-sub' }, desktop.admittedName ? t('rec.previewbarAdmitted', { name: desktop.admittedName }) : t('rec.previewbarAutoAdmit')),
            desktop.active && desktop.taskPausedByPreview && h('div', { className: 'wps-rec-previewbar-sub' }, t('rec.previewbarHeld')),
            desktop.active && trialDue && !desktop.expiryError && h('div', { className: 'wps-rec-previewbar-sub' }, t('rec.previewbarOverdue')),
            desktop.active && desktop.expiryError && h('div', { className: 'wps-rec-previewbar-sub wps-tone-warn' }, t('rec.previewbarExpiryError', { detail: desktop.expiryError })),
            desktop.active && !desktop.canUndo && h('div', { className: 'wps-rec-previewbar-sub wps-tone-warn' }, t('rec.previewbarBeforeMissing')),
            desktop.stale && h('div', { className: 'wps-rec-previewbar-sub' }, t('rec.previewbarStaleSub')),
          ),
          desktop.active && h('button', {
            type: 'button', className: 'wps-btn wps-rec-undo',
            title: t('rec.undoAria'), 'aria-label': t('rec.undoAria'),
            disabled: !!desktopBusy || !desktop.canUndo,
            onClick: () => void runDesktop('recommend_undo'),
          }, h(UndoGlyph, { size: 14 }), h('span', null, desktopBusy === 'recommend_undo' ? t('rec.undoing') : t('rec.undo'))),
          desktop.stale && h('button', {
            type: 'button', className: 'wps-btn',
            disabled: !!desktopBusy,
            onClick: () => void runDesktop('recommend_undo'),
          }, h(UndoGlyph, { size: 14 }), h('span', null, desktopBusy === 'recommend_undo' ? t('rec.undoing') : t('rec.endPreview'))),
        ),
        h('div', { className: 'wps-rec-body' },
          loading && !data && h('div', { className: 'wps-rec-loading', role: 'status' }, t('rec.loading')),
          notice && h('div', { className: 'wps-notice', role: 'status', 'aria-live': 'polite' },
            h('span', { className: 'wps-notice-text' + (notice.tone === 'warn' ? ' wps-tone-warn' : notice.tone === 'error' ? ' wps-tone-error' : '') }, notice.text),
            h('button', { type: 'button', className: 'wps-dismiss', 'aria-label': t('action.dismiss'), onClick: () => setNotice(null) }, '×')),
          shownError && h('div', { className: 'wps-notice', role: 'alert', 'aria-live': 'assertive' },
            h('span', { className: 'wps-notice-text wps-tone-error' }, shownError),
            !data && h('button', { type: 'button', className: 'wps-linkbtn', onClick: () => { actionErrorRef.current = false; setError(''); setLoading(true); void refreshStatus(); } }, t('action.retry'))),
          data && h(React.Fragment, null,
            !eligible && h('div', { className: 'wps-rec-panel' },
              h('div', { className: 'wps-rec-panel-title' }, t('rec.title')),
              h('div', { className: 'wps-rec-availability' }, t('rec.needMore', { count: data.libraryCount, min: data.minLibrary })),
              h('div', { className: 'wps-rec-intro' }, t('rec.intro'))),
            eligible && (generating || busy === 'recommend_build') && h(React.Fragment, null,
              h('div', { className: 'wps-rec-progress', role: 'status', 'aria-live': 'polite' },
                h('div', { className: 'wps-rec-progress-label' }, progressLabel),
                h('div', { className: 'wps-rec-track' }, h('div', { className: 'wps-rec-fill', style: { width: progressPercent + '%' } })),
                h('div', { className: 'wps-rec-hint' }, t('rec.busyHint'))),
              error && null),
            eligible && !generating && !ready && h('div', { className: 'wps-rec-panel' },
              h('div', { className: 'wps-rec-panel-title' }, t('rec.title')),
              h('div', { className: 'wps-rec-intro' }, t('rec.intro')),
              h('div', { className: 'wps-rec-availability' }, t('rec.eligible', { count: data.libraryCount, min: data.minLibrary })
                + (data.poolCount > 0 && data.poolCount < data.poolTarget ? ` · ${t('rec.poolMeta', { pool: data.poolCount, target: data.poolTarget, batch: 0, current: 0, total: data.recommendedCount })}` : '')),
              h('div', { className: 'wps-rec-actions' },
                h('button', {
                  type: 'button', className: 'wps-btn wps-rec-primary', disabled: desktopLocked,
                  onClick: () => void runRec('recommend_build'),
                }, h(SparklesGlyph, { size: 15 }), h('span', null, busy === 'recommend_build' ? t('rec.starting') : t('rec.start'))),
              ),
              h('div', { className: 'wps-rec-hint' }, t('rec.busyHint')),
              h('div', { className: 'wps-rec-hint' }, t('rec.privacy')),
              h('div', { className: 'wps-rec-hint' }, t('rec.copyright'))),
            ready && !generating && analysis && h(React.Fragment, null,
              h('div', { className: 'wps-rec-panel' },
                h('div', { className: 'wps-rec-analysis-head' },
                  h('span', { className: 'wps-rec-panel-title' }, t('rec.common')),
                  h('span', { className: 'wps-rec-badge' + (analysis.aiUsed ? '' : ' is-local') }, h(SparklesGlyph, { size: 12 }), t(analysis.aiUsed ? 'rec.aiBadge' : 'rec.localBadge'))),
                h('div', { className: 'wps-rec-summary' }, lang.startsWith('zh') ? analysis.summaryZh : analysis.summaryEn),
                h('div', { className: 'wps-rec-fact' },
                  h('span', { className: 'wps-rec-fact-label' }, t('rec.themes')),
                  h('div', { className: 'wps-rec-chips' }, (analysis.themes || []).map((theme, i) => h('span', { className: 'wps-rec-chip', key: i }, theme)))),
                h('div', { className: 'wps-rec-fact' },
                  h('span', { className: 'wps-rec-fact-label' }, t('rec.keywords')),
                  h('div', { className: 'wps-rec-chips' }, (analysis.keywords || []).map((keyword, i) => h('span', { className: 'wps-rec-chip', key: i }, keyword)))),
                h('div', { className: 'wps-rec-fact' },
                  h('span', { className: 'wps-rec-fact-label' }, t('rec.queries')),
                  h('span', null, (analysis.queries || []).join(' · '))),
                palette.length > 0 && h('div', { className: 'wps-rec-fact' },
                  h('span', { className: 'wps-rec-fact-label' }, t('rec.palette')),
                  h('span', { className: 'wps-rec-swatches' }, palette.map((entry) => h('span', {
                    className: 'wps-rec-swatch', key: entry.hex, title: entry.hex + ' ' + Math.round(entry.share * 100) + '%',
                    style: { backgroundColor: entry.hex },
                  })))),
              ),
              h('div', { className: 'wps-rec-meta' },
                h('span', { className: 'wps-rec-section-title' }, t('rec.recommended', { count: data.recommended.length })),
                h('span', null, t('rec.poolMeta', { pool: data.poolCount, target: data.poolTarget, batch: data.batchNumber, current: data.recommended.length, total: data.recommendedCount })
                  + (data.updatedAt ? ' · ' + t('rec.updated', { time: formatTime(data.updatedAt) }) : ''))),
              h('div', { className: 'wps-rec-hint' }, t('rec.scoreNote')),
              h('div', { className: 'wps-rec-hint' }, t('rec.rightsShort')),
              h('div', { className: 'wps-rec-card-grid' },
                data.recommended.map((item) => {
                  const active = Boolean(desktop && desktop.active && desktop.candidate && desktop.candidate.id === item.id);
                  const applying = desktopBusy === 'recommend_apply' && pendingApplyId === item.id;
                  const applyLabel = active ? t('rec.appliedButton') : applying ? t('rec.applying') : t('rec.applyButton');
                  return h('article', { className: 'wps-rec-card', key: item.id },
                    h('div', { className: 'wps-rec-shot-wrap' },
                      h('button', {
                        type: 'button', className: 'wps-rec-shot',
                        title: t('rec.previewHint'), 'aria-label': t('rec.previewAria', { title: item.title }),
                        onClick: (event) => { if (event.detail <= 1) openPreview(item, event); },
                        onDoubleClick: (event) => { event.preventDefault(); openPreview(item, event); },
                        onKeyDown: (event) => {
                          if (event.key === 'Enter' || event.key === ' ') {
                            event.preventDefault();
                            openPreview(item, event);
                          }
                        },
                      },
                        h('img', {
                          className: 'wps-rec-card-img',
                          src: API + '/recommend/image?id=' + encodeURIComponent(item.id),
                          alt: item.title, loading: 'lazy', draggable: false,
                        }),
                        h('span', { className: 'wps-rec-shot-hint', 'aria-hidden': 'true' }, h(ExpandGlyph, { size: 11 }), t('rec.previewHint'))),
                      h('button', {
                        type: 'button', className: 'wps-rec-expand',
                        title: t('rec.previewAria', { title: item.title }), 'aria-label': t('rec.previewAria', { title: item.title }),
                        onClick: (event) => openPreview(item, event),
                      }, h(ExpandGlyph, { size: 14 }))),
                    h('button', {
                      type: 'button', className: 'wps-rec-apply' + (active ? ' is-active' : '') + (applying ? ' is-busy' : ''),
                      disabled: desktopLocked || active,
                      title: active ? t('rec.appliedButton') : t('rec.applyAria', { title: item.title }),
                      'aria-label': active ? t('rec.appliedButton') : t('rec.applyAria', { title: item.title }),
                      onClick: (event) => requestApply(item, event),
                    }, active && h(CheckGlyph, { size: 13 }), h('span', null, applyLabel)),
                    h('div', { className: 'wps-rec-card-body' },
                      h('div', { className: 'wps-rec-card-top' },
                        h('span', { className: 'wps-rec-domain', title: item.sourceTitle || item.title }, t('rec.source', { domain: item.sourceDomain })),
                        h('span', { className: 'wps-rec-match', title: t('rec.scoreNote') }, t('rec.score', { score: item.scorePercent }))),
                      h('div', { className: 'wps-rec-card-title', title: item.title }, item.title),
                      h('div', { className: 'wps-rec-reasons' },
                        (item.reasons || []).map((reason, i) => h('span', { className: 'wps-rec-reason', key: i }, t('rec.reason.' + reason))))
                    )
                  );
                })),
              h('div', { className: 'wps-rec-footer' },
                h('div', null, t('rec.copyright')),
                h('div', null, t('rec.privacy')),
                h('div', { className: 'wps-rec-actions' },
                  h('button', {
                    type: 'button', className: 'wps-btn', disabled: desktopLocked,
                    onClick: () => void runRec('recommend_build'),
                  }, h(RefreshGlyph, { size: 14 }), h('span', null, t('rec.rebuild'))))),
            ),
          ),
        )),
        previewItem && h('div', {
          className: 'wps-rec-lightbox',
          onMouseDown: (event) => {
            if (event.target === event.currentTarget && Date.now() - previewOpenedAtRef.current > 350) setPreviewId(null);
          },
        },
          h('div', {
            className: 'wps-rec-lightbox-panel',
            role: 'dialog', 'aria-modal': 'true', 'aria-label': t('rec.largePreview', { title: previewItem.title }),
            tabIndex: -1, ref: lightboxRef,
          },
            h('div', { className: 'wps-rec-lightbox-head' },
              h('div', { className: 'wps-rec-lightbox-heading' },
                h('span', { className: 'wps-rec-lightbox-eyebrow' }, t('rec.title')),
                h('div', { className: 'wps-rec-lightbox-title', title: previewItem.title }, previewItem.title)),
              h('button', {
                type: 'button', className: 'wps-btn wps-icon-btn',
                title: t('rec.lightboxClose'), 'aria-label': t('rec.lightboxClose'),
                onClick: () => setPreviewId(null),
              }, h(Svg, { size: 16 }, h('path', { d: 'M6 6l12 12M18 6L6 18' })))),
            h('div', { className: 'wps-rec-lightbox-stage' },
              h('img', {
                src: API + '/recommend/image?id=' + encodeURIComponent(previewItem.id),
                alt: previewItem.title, draggable: false,
              })),
            h('div', { className: 'wps-rec-lightbox-foot' },
              h('div', { className: 'wps-rec-lightbox-info' },
                h('div', { className: 'wps-rec-lightbox-meta' }, t('rec.lightboxMeta', { domain: previewItem.sourceDomain, score: previewItem.scorePercent })),
                h('div', { className: 'wps-rec-lightbox-note' }, t('rec.lightboxNote')),
                previewIsActive && h('div', { className: 'wps-rec-lightbox-note wps-rec-lightbox-trial' },
                  trialDue ? t('rec.previewbarOverdue') : t('rec.lightboxTrial', { time: trialCountdown }))),
              h('div', { className: 'wps-rec-lightbox-actions' },
                desktop && desktop.active && h('button', {
                  type: 'button', className: 'wps-btn wps-rec-undo',
                  title: t('rec.undoAria'), 'aria-label': t('rec.undoAria'),
                  disabled: !!desktopBusy || !desktop.canUndo,
                  onClick: () => void runDesktop('recommend_undo'),
                }, h(UndoGlyph, { size: 14 }), h('span', null, desktopBusy === 'recommend_undo' ? t('rec.undoing') : t('rec.undo'))),
                desktop && desktop.stale && h('button', {
                  type: 'button', className: 'wps-btn', disabled: !!desktopBusy,
                  onClick: () => void runDesktop('recommend_undo'),
                }, h(UndoGlyph, { size: 14 }), h('span', null, desktopBusy === 'recommend_undo' ? t('rec.undoing') : t('rec.endPreview'))),
                h('button', {
                  type: 'button', className: 'wps-btn wps-rec-primary',
                  disabled: desktopLocked || previewIsActive,
                  title: previewIsActive ? t('rec.appliedButton') : t('rec.applyAria', { title: previewItem.title }),
                  'aria-label': previewIsActive ? t('rec.appliedButton') : t('rec.applyAria', { title: previewItem.title }),
                  onClick: (event) => requestApply(previewItem, event),
                }, previewIsActive && h(CheckGlyph, { size: 14 }), h('span', null, previewApplying ? t('rec.applying') : previewIsActive ? t('rec.appliedButton') : t('rec.applyButton')))),
            ),
          ),
        ),
        askPrevious && h('div', {
          className: 'wps-rec-ask',
          onMouseDown: (event) => {
            if (event.target === event.currentTarget && !desktopBusy) setAskPrevious(null);
          },
        },
          h('div', {
            className: 'wps-rec-ask-panel', role: 'alertdialog', 'aria-modal': 'true',
            'aria-labelledby': 'wps-rec-ask-title', 'aria-describedby': 'wps-rec-ask-desc',
            tabIndex: -1, ref: askRef,
          },
            h('div', { className: 'wps-rec-ask-kicker' }, h(SparklesGlyph, { size: 14 }), t('rec.askKicker')),
            h('h3', { id: 'wps-rec-ask-title', className: 'wps-rec-ask-title' }, t('rec.askTitle')),
            h('p', { id: 'wps-rec-ask-desc', className: 'wps-rec-ask-desc' }, t('rec.askDesc', {
              previous: askPrevious.current?.title || askPrevious.current?.id || '',
              next: askPrevious.next?.title || askPrevious.next?.id || '',
            })),
            h('div', { className: 'wps-rec-ask-compare' },
              h('div', { className: 'wps-rec-ask-card' },
                h('img', { src: API + '/recommend/image?id=' + encodeURIComponent(askPrevious.current.id), alt: askPrevious.current.title || '', draggable: false }),
                h('span', { className: 'wps-rec-ask-tag' }, t('rec.askPrevious')),
                h('span', { className: 'wps-rec-ask-name' }, askPrevious.current.title || askPrevious.current.id)),
              h('span', { className: 'wps-rec-ask-arrow', 'aria-hidden': 'true' }, '→'),
              h('div', { className: 'wps-rec-ask-card is-next' },
                h('img', { src: API + '/recommend/image?id=' + encodeURIComponent(askPrevious.next.id), alt: askPrevious.next.title || '', draggable: false }),
                h('span', { className: 'wps-rec-ask-tag' }, t('rec.askNext')),
                h('span', { className: 'wps-rec-ask-name' }, askPrevious.next.title || askPrevious.next.id))),
            h('div', { className: 'wps-rec-ask-note' }, t('rec.askNote')),
            h('div', { className: 'wps-rec-ask-actions' },
              h('button', {
                type: 'button', className: 'wps-btn wps-rec-ask-primary', disabled: !!desktopBusy,
                onClick: () => confirmPrevious('admit'),
              }, h(CheckGlyph, { size: 14 }), h('span', null, t('rec.askAdmit'))),
              h('button', {
                type: 'button', className: 'wps-btn', disabled: !!desktopBusy,
                onClick: () => confirmPrevious('discard'),
              }, h('span', null, t('rec.askDiscard'))),
              h('button', {
                type: 'button', className: 'wps-btn wps-rec-ask-cancel', disabled: !!desktopBusy,
                onClick: () => setAskPrevious(null),
              }, h('span', null, t('rec.askCancel'))))),
        ),
      ));
    }

    return {
      inject: ['slots', 'locale'],
      apply(ctx) {
        ctx.effect(() => ctx.locale.register(NS, { zh: ZH, en: EN }), 'wallpaper-studio: locale dictionaries');
        ctx.slots.inject('sidebar.footer.action', () => ctx.slots.register({
          name: 'sidebar.footer.action',
          id: 'wallpaper-curator-launcher',
          order: 50,
          locale: NS,
        }, WallpaperLauncher));
        ctx.slots.inject('sidebar.footer.action', () => ctx.slots.register({
          name: 'sidebar.footer.action',
          id: 'wallpaper-curator-recommend-launcher',
          order: 51,
          locale: NS,
        }, RecommendationLauncher));
        ctx.slots.inject('shell.overlay', () => ctx.slots.register({
          name: 'shell.overlay',
          id: 'wallpaper-curator-modal',
          order: 60,
          locale: NS,
        }, WallpaperOverlay));
        ctx.slots.inject('shell.overlay', () => ctx.slots.register({
          name: 'shell.overlay',
          id: 'wallpaper-curator-recommend-modal',
          order: 61,
          locale: NS,
        }, RecommendationOverlay));
      },
    };
  },
});
