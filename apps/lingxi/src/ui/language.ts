// Translate UI labels only. Never pass agent output, nicknames, or reminder
// contents through a translation service or rewrite editable fields.
export const language = localStorage.getItem('lingxi.language') === 'en' ? 'en' : 'zh';
const labels: Record<string,string> = {
  '主页':'Home','装扮':'Looks','互动':'Play','性格':'Traits','设置':'Settings','健康':'Health','空间':'Scene','动态':'Activity',
  '选择伙伴':'Choose companion','实时同步桌面':'Synced to desktop','切换伙伴':'Switch companion','切换空间主题':'Change scene','陪伴记录与提醒':'Activity and reminders','主导航':'Navigation','查看 Agent 动态':'View agent activity','Agent 状态':'Agent status','Agent 暂无报告':'No agent updates',
  '健康计划':'Wellness plan','每日健康计划':'Daily breaks','管理日程提醒':'Manage reminders',
  '开启后每天由桌面伙伴提醒你休息。':'Get a gentle reminder at each of these times.',
  '每日健康计划已开启':'Daily breaks enabled','已关闭健康计划，其他日程保留':'Daily breaks off. Your other reminders are unchanged.',
  '伙伴昵称':'Nickname','仅对当前伙伴生效':'For this companion','保存':'Save','性格备注':'Personality notes','已保存':'Saved',
  '宠物':'Pet','桌面宠物':'Desktop pet','小伙伴':'Companions','灵犀空间':'Scenes','光影氛围':'Lighting',
  '晨曦画室':'Studio','暖灰日光':'Daylight','云雾青岚':'Mist','湖山晨露':'Lakeside','暮光浮屿':'Dusk','霞光水镜':'Sunset','星穹夜境':'Night','深邃暗色':'Dark','竹韵古庭':'Courtyard','青石水墨':'Ink & Stone',
  '桌面右键可快捷互动':'Right-click your companion to play','相伴天数':'Days together','今日分钟':'Minutes today','鱼干':'Treats','贴贴':'Pats','快捷互动':'Quick actions','日程提醒':'Reminders','到点气泡轻提醒':'Bubble alerts','暂无提醒':'No reminders','每天':'Daily','添加':'Add',
  'AI 扩展联动':'AI integrations','同步工具任务状态':'Task updates','读取中…':'Loading…','互动动作':'Actions','轻点即刻回应':'Click to play','喂鱼干':'Treat','卖个萌':'Pose','桌面玩具':'Toys','再点收起':'Click again to put away','翻肚皮':'Roll over','收起玩具':'Put toys away','桌面演出':'Performances','不挡操作':'Click-through','停止演出':'Stop','动作与神态':'Gestures','打个招呼':'Say hello','随机台词':'Random line','实时动作':'Actions','情绪表情':'Expressions','角色台词':'Lines','桌面气泡':'Speech bubble','头顶冒泡':'Show above pet','发送':'Send',
  '打招呼':'Wave','点头':'Nod','摇头':'Shake head','转圈':'Spin','鞠躬':'Bow','欢呼':'Cheer','伸懒腰':'Stretch','踩奶':'Knead','打哈欠':'Yawn','抖抖毛':'Shake','揣手手':'Loaf','舔爪爪':'Groom','起跳':'Jump','逗猫棒':'Wand','挥动追扑':'Chase','毛线球':'Yarn','抛球弹跳':'Bounce','激光笔':'Laser','红点潜扑':'Pounce','轻抚撸猫':'Pet','摸头翻肚':'Belly rub',
  '体型':'3D models','保留毛色':'Keep coat','大图':'Zoom','毛色':'Coats','自定义资源':'Custom assets','资源目录':'Folder','导出模板':'Export','重载':'Reload','恢复默认':'Reset','未安装本地模型包':'Optional pack not installed','需安装 Chrome 并支持 WebGPU':'Requires Chrome with WebGPU',
  '灵犀奶猫':'Lingxi kitten','修长短毛猫':'Lean shorthair','圆润短毛猫':'Round shorthair','长毛巴厘猫':'Balinese','狸花加白猫':'White tabby','模型 A':'Model A','模型 B':'Model B','模型 C':'Model C','模型 E':'Model E',
  '性格倾向':'Temperament','调节走动、玩耍与小憩节奏':'Walking, play and naps','独立':'Independent','好奇':'Curious','温柔':'Gentle','玩心':'Playful','困意':'Sleepy','光标避让':'Avoid cursor','切换后立即生效':'Applies immediately','安静':'Calm','均衡':'Balanced','活泼':'Lively',
  '桌面尺寸':'Size','小':'S','中':'M','大':'L','桌面视角':'Camera','实时生效':'Live','仰视':'Low','抬头对视':'Look up','平视':'Eye level','正面平视':'Front','游戏视角':'Classic','3/4 经典':'3/4 view','俯身':'High','略俯视':'Tilt down','俯视':'Above','高空全局':'Top view','自动':'Auto','随动切换':'Follow',
  '桌面显示':'Visibility','隐藏形象':'Hide pet','显示形象':'Show pet','重置位置':'Recenter','打开调试台':'Debug','声音与语音':'Audio','语音朗读':'Read aloud','常用台词离线播报，其余使用语音合成':'Offline phrases and synthesized speech','互动音效':'Sound effects','轻柔本机音效，全伙伴通用':'Local sounds for all companions','音量':'Volume','试听音色':'Preview voice','专注与免打扰':'Focus','避开输入区域':'Avoid text fields','仅感知输入框坐标，不读取输入内容':'Uses field position only','前往授权':'Grant access','偶发小惊喜':'Surprises','间隔不少于 10 分钟，关闭后仍可手动触发':'At least 10 minutes apart. Manual triggers still work.',
  '本地桥与 MCP 能力':'Local bridge and MCP','检查中…':'Checking…','桥接':'Bridge','令牌':'Token','工具':'Tool','用途':'Purpose','风险':'Risk','AI 工具联动':'AI tools','实时响应任务进度与提醒':'Live task updates','○ 未接入':'○ Offline','未安装 hooks':'Hooks not installed','一键接入':'Connect','断开':'Disconnect','暂无任务记录':'No activity yet','正在检查…':'Checking…','查看说明':'Instructions','权限与调用日志':'Permissions and log','权限':'Access','次数':'Calls','最近':'Recent','时间':'Time','接口':'API','字段':'Fields','结果':'Result','收起面板':'Close panel','返回设置':'Back to settings',
};
export const uiText=(text:string)=>language==='en' ? labels[text] ?? text : text;

function localize(node:Node){
  if(node instanceof Text){
    const key=node.data.trim();
    if(Object.prototype.hasOwnProperty.call(labels,key))node.data=node.data.replace(key,labels[key]);
  }else if(node instanceof HTMLElement){
    for(const attr of ['aria-label','title','placeholder']){
      const value=node.getAttribute(attr);
      if(value && Object.prototype.hasOwnProperty.call(labels,value))node.setAttribute(attr,labels[value]);
    }
    node.childNodes.forEach(localize);
  }
}
export function setupLanguage(){
  const select=document.querySelector<HTMLSelectElement>('#language')!;
  select.value=language;
  select.onchange=()=>{localStorage.setItem('lingxi.language',select.value);location.reload()};
  if(language!=='en')return;
  document.documentElement.lang='en';
  localize(document.body);
  const observer=new MutationObserver(changes=>{
    for(const change of changes)change.addedNodes.forEach(localize);
  });
  // Only observe generated controls. User content is outside these lists.
  for(const el of document.querySelectorAll('#page-title,#agent-strip,#page-play,#page-settings,#kitten-model-options,#kitten-coat-tabs,#notice,#scenes,.roster-group-label')){
    observer.observe(el,{childList:true,subtree:true});
  }
}
