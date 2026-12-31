/* =========================================================
 * plugins/pinyin/pinyin_core.js — 중국어 문장 → 한어병음(순수 함수)
 * - 선택 플러그인: plugins/pinyin 폴더를 지우면 기능이 통째로 빠진다(index.html의 data-optional 줄은 남아도 된다).
 * - DOM에 의존하지 않는다(화면은 pinyin_ui.js). 브라우저 전역(App.Pinyin)과 Node(module.exports) 양쪽에서 불러온다.
 * - ⚠ 이 파일의 규칙이나 데이터 형식을 바꾸면 tools/build-pinyin-data.js를 다시 돌린다.
 *   예외 표는 "이 코어의 결과가 정답과 다른 문장"이라 코어가 바뀌면 표도 어긋난다.
 *   빌드 스크립트가 이 파일을 그대로 불러 비교하므로 규칙을 따로 구현하지 않는다.
 * - 데이터(App.Pinyin.dataZh): t2s=번체→간체 글자쌍 나열, chars="글자병음 글자병음…", words="단어=병음 병음|…", wei=为 문맥 점수표, de=得 문맥 점수표.
 *   병음은 숫자 성조(ni3, lü4, 경성 5)로 담고 화면에 보일 때 표기를 바꾼다. 번체는 간체로 1:1 바꿔 찾고 원문은 그대로 둔다.
 * - 띄어쓰기 단위 표시(convert의 unit='word')는 따로 받은 단어 목록 App.Pinyin.wordsZh("단어+비용|…", 병음 없음)로 끊는 자리만 정한다 —
 *   읽기(병음)는 unit과 무관하게 같아서 이 표시를 바꿔도 예외 표를 다시 빌드할 필요가 없다. 단 목록은 띄어쓰기 분할과 엇갈리는 단어의 밑줄(_crosses)과 A不A·V一V 가운데 글자의 경성 판정(_neutralMid)에도 쓰이므로, 단어를 더하면 snapshot으로 확인한다.
 *   App.Pinyin.wordsZhShow는 표시 분할에만 보태는 단어라 읽기·밑줄은 바뀌지 않는다.
 * - convertMarked는 convert와 같은 글자에 "추측한 읽기(g)" 표시를 더한 화면용 — 읽기 계산은 같다.
 * - 사용자 수정(setFixes): 문장 + 글자 위치 → 읽기. 문장 단위로만 걸려 다른 문장의 같은 글자에는 번지지 않는다. 우선순위는 사용자 수정 > 예외 표 > 규칙.
 * - 한 글자만으로 안 갈리는 다음자는 단어 표(최장일치)가 먼저 잡고, 단어로 못 잡는 것만 RULES가 앞뒤 글자로 고른다.
 * - readings()가 층을 쌓는 순서는 우선순위 그 자체라 바꾸지 않는다: 사전·RULES(_tokenize) → 성조 변화(_sandhi) → 예외 표 → 경성 보정 → 반복형 →
 *   내 수정(u) → 옮겨 적용(l, 밑줄 자리만) → 바뀐 읽기 앞 不·一 재계산.
 * - 파일 안 순서(위에서 아래): 사전 적재 → 문맥 상수·WORD_BLOCK → 규칙 보조 함수 → RULES → 글자 선택(_charPick) → 분할·가로채기 →
 *   为·得 점수표 → _tokenize → 밑줄(g) 판정 → 성조 변화 → 사용자 수정·학습·가져오기 → readings → 띄어쓰기·표시 변환 → 공개 API.
 * ========================================================= */
(function () {
  'use strict';

  const root = typeof window !== 'undefined' ? window : {};
  root.App = root.App || {};
  const P = root.App.Pinyin = root.App.Pinyin || {};

  const ATTRIBUTION = { text: 'CC-CEDICT (CC BY-SA 4.0)', url: 'https://cc-cedict.org/' };

  let _t2s = null;
  let _chars = null;
  let _words = null;
  let _maxWord = 1;

  function _load() {
    if (_chars) return true;
    const d = P.dataZh;
    if (!d) return false;
    _t2s = new Map();
    for (let i = 0; i + 1 < d.t2s.length; i += 2) _t2s.set(d.t2s.charAt(i), d.t2s.charAt(i + 1));
    _chars = new Map();
    d.chars.split(' ').forEach((e) => { if (e) _chars.set(e.charAt(0), e.slice(1)); });
    _words = new Map();
    _maxWord = 1;
    d.words.split('|').forEach((e) => {
      const k = e.indexOf('=');
      if (k < 2) return;
      _words.set(e.slice(0, k), e.slice(k + 1));
      if (k > _maxWord) _maxWord = k;
    });
    return true;
  }

  function setData(d) {
    P.dataZh = d;
    _chars = null;
    _byChar = null;
  }

  // 고치기 후보. 한자 플러그인의 후보(kMandarin·kXHC1983)에는 地方(fang5)·东西(xi5) 같은 경성과 和 huò·差 cī가 빠져 있어
  // 사전 단어들이 그 글자를 읽는 값을 모은다. 흔한 것부터.
  let _byChar = null;
  function charReadings(ch) {
    if (!_load()) return [];
    if (!_byChar) {
      _byChar = new Map();
      _words.forEach((syls, w) => {
        const p = syls.split(' ');
        const cs = Array.from(w);
        if (p.length !== cs.length) return;
        cs.forEach((c, k) => {
          if (!_byChar.has(c)) _byChar.set(c, new Map());
          const m = _byChar.get(c);
          m.set(p[k], (m.get(p[k]) || 0) + 1);
        });
      });
    }
    const c = _t2s.get(ch) || ch;
    const out = Array.from(_byChar.get(c) || []).sort((a, b) => b[1] - a[1]).map((x) => x[0]);
    const def = _chars.get(c);
    if (def && out.indexOf(def) < 0) out.unshift(def);
    return out;
  }

  // 〇(숫자 영)는 한자 블록 밖이라 따로 넣는다 — 二〇一六年이 병음 없이 지나가지 않게.
  function isHan(c) { return (c >= '㐀' && c <= '鿿') || c === '〇'; }
  function has(set, c) { return c !== '' && set.indexOf(c) >= 0; }
  // 还给我们讲了·还给地方政府造成·还给予照顾(더불어 ~에게 해 주다)는 hái. 把书还给他·归还给·打完电话就还给你(돌려주다)는 huán.
  // 还给了他一个机会처럼 양쪽 다 되는 꼴은 건드리지 않는다. i는 还의 위치
  function _isHaiGei(s, i) {
    if (s[i] !== '还' || s[i + 1] !== '给' || has('把将归交退送递偿', s[i - 1] || '')) return false;
    if (/[把将]/.test(s.slice(Math.max(0, i - 12), i).join('').split(/[，。！？；,.!?;]/).pop())) return false; // 把要还给你的书带来처럼 같은 절 앞에 把·将이 있으면 돌려주는 말
    if (has('帮替', s[i + 2] || '')) return false; // 还给帮我拍了照的同事: 帮我…가 받는 사람을 꾸민다
    return s[i + 2] === '予' || /^[^，。！？；,.!?;把将]{1,10}?(?:造成|带来|留下|注册|[做讲发起挖拍折写颁演铺装谈])/.test(s.slice(i + 2, i + 14).join('')) || _haiGeiDoes(s, i);
  }
  // 위 동사 목록에 없는 말: 받는 사람 뒤에 "동사+了/过+목적어"나 해 주는 뜻의 동사가 오면 hái(还给我买了书包·还给员工提供午餐).
  // 품사표에 없거나 틀린 낱말이 있어 동사 품사만으로는 못 정하고(还给他保管·还给学生订正은 huán), 뒤에 了·过와 목적어가 있는지로 가른다.
  const HAIGEI_LEFT = /^(?:没有?|不|未|别|勿|请|快|才|先|已经?|早已|早就|要|会|能|可以?|应该?|应当|必须|得|想|肯|愿意|打算|准备|终于|最终|全部|马上|立刻|尽快|是|被|由|让|须|需要?|亲手|无法|不[能会肯想]|必|完|后|返|发|寄|捐|转)$/; // 게다가의 还는 조동사·부정보다 앞에 온다(还要给)
  const HAIGEI_STOP = /^(?:[后时前就让并来去以才便是则又也再吗吧呢啊但而]|[之以][后前]|时候|的话|用来|以便|因为|所以)$/;
  const HAIGEI_GIVE = /^(?:提供|带来|送来|造成|留下|创造|制造|介绍|推荐|展示|赋予|增添|增加|布置|安排|准备|捐献|捐赠)$/;
  const HAIGEI_KIN = /^.{1,2}的[^，。]{0,3}?(?:孩子|儿子|女儿|父亲|母亲|父母|爸|妈|朋友|同[学事]|家人|老师|弟|妹|哥|姐|妻子|丈夫|亲)/;
  function _haiGeiDoes(s, i) {
    if (!_loadWordSet()) return false;
    const left = s.slice(Math.max(0, i - 30), i).join('').split(/[，。！？；,.!?;]/).pop();
    if (/[把将借欠租捡拾]/.test(left)) return false;
    let e = i;
    while (s[e - 1] === ' ') e--;
    if (e > 0 && isHan(s[e - 1]) && HAIGEI_LEFT.test(s.slice(_segAt(s, e - 1)[0], e).join(''))) return false;
    if (s[i + 2] === '出') return _segAt(s, i + 2)[1] === i + 3 && !has('售租借版资让', s[i + 3] || ''); // 还|给出了建议. 还给出版社·还给出租车司机는 돌려주다
    const to = s.slice(i + 2, i + 12).join('');
    if (/^(?:[我你您他她它]们?)的/.test(to) && !HAIGEI_KIN.test(to)) return false; // 还给他的书少了两页: 받는 사람이 아니라 "돌려준 책"
    for (let k = i + 2, prev = ''; k < Math.min(s.length, i + 20);) {
      const c = s[k];
      if (/[，。！？；,.!?;：:]/.test(c) || (!prev && c === '了')) return false;
      if (!isHan(c)) { k++; continue; }
      const end = _segAt(s, k)[1], w = s.slice(k, end).join('');
      if (prev && HAIGEI_STOP.test(w)) return false;
      if (prev && prev !== '的') {
        const n = s[end] || '', pos = _wordPos.get(w), le = n === '去' ? end + 1 : end; // 送去了棉被
        if (HAIGEI_GIVE.test(w) && (n === ' ' || isHan(n)) && !has('的给', n)) return true; // 还给你们提供给我的账户는 받는 사람이 따로 있다
        // 한 글자는 품사가 빠지거나 틀린 것이 많아 전치사·부사만 뺀다. 养玩骑住花欠丢는 남에게 해 주는 일이 아니다
        if (has('了过', s[le] || '') && !/^[去来走回到有没是在得给对和与养玩骑住花欠丢]/.test(w) && (pos === 'v' || (w.length === 1 && !has('rpd', pos || '-')))) {
          const obj = s.slice(le + 1, le + 9).join('');
          // 还给他看了三遍才看懂的同学처럼 횟수·기간만 있고 목적어가 없으면 어느 쪽인지 몰라 그대로 둔다
          return /^[^，。！？；：,.!?;:、吗吧呢啊的]/.test(obj) && !/^[好几一两二三四五六七八九十半多0-9]+个?(?:遍|次|回|趟|天|年|月|星期|小时|分钟|会儿?|阵子?|下)(?:[^㐀-鿿]|$|[就才也又还都])/.test(obj);
        }
      }
      prev = w; k = end;
    }
    return false;
  }

  // 문장 속 동사 数(세다): 조동사·去来·没 뒤에서 보어나 셀 대상이 바로 올 때. 正数·在数中처럼 명사와 겹치는 진행형은 받지 않는다
  const SHU_AUX = /^(?:想|会|能|能够|可以|得|敢|开始|继续|不想|不会|不能|不敢|懒得|忘了|喜欢|学会|一边|一直|先)$/;
  function _shuVerb(s, i) {
    if (!_loadWordSet() || !i || !isHan(s[i - 1])) return false;
    const me = _segAt(s, i);
    if (me[0] !== i || me[1] !== i + 1) return false;
    const z = _segAt(s, i - 1), w1 = s.slice(z[0], i).join('');
    const w2 = z[0] && isHan(s[z[0] - 1]) ? s.slice(_segAt(s, z[0] - 1)[0], z[0]).join('') : '';
    const no = /^没有?$/.test(w1);
    if (!no && !SHU_AUX.test(w1) && w1 !== '去' && w1 !== '来') return false;
    if (/^(?:的|这|那|个|种|一|该|各|之)$/.test(w2)) return false; // 一样的得数
    const n = s[i + 1] || '', nw = isHan(n) ? s.slice(i + 1, _segAt(s, i + 1)[1]).join('') : n;
    if (!isHan(n) && !/[0-9０-９]/.test(n)) return !no;
    if (SHU_UNIT.test(nw)) return false; // 会数日
    if (/^(?:完|好|清|清楚|到|出|得|下去|过来|起来)$/.test(nw)) return true;
    return !no && (!isHan(n) || /^[nr]$/.test(_wordPos.get(nw) || ''));
  }

  // 앞뒤 글자로 고르는 다음자. 못 잡으면 undefined → 글자 기본 읽기.
  // 단어 표에 있는 단어는 여기까지 오지 않으므로, 여기는 "단어로 만들 수 없는 문법적 쓰임"과 흔한 짝만 둔다.
  const DE_NEXT = '不很太好多快慢真更极特十清干漂整流稳高远深浅大小长短早晚对准走停动站坐跑哭笑说';
  const DEI_PREV = '我你您他她它咱们姆须需';
  const DEI_ADV_PREV = '也就才还都又再先总';
  const DE_GET_PREV = '只夺获獲取赢贏博求所';
  // 得病·得奖·得名·得主·得票은 앞이 대명사여도 dé (分은 넣지 않는다 — 你得分清楚는 děi)
  const DE_ONLY_NEXT = '病奖名主票知以意罪体力当逞益利失癌';
  const DE_LEAD_PREV = '能会可才就要将必应该都也还又并均而但只仅未没不无难终于先再我你他她它们姆须需里裡上下中内內后後前时時间天年地权法文节節亚亞片生在从己果是以刻那一周週';
  const DE_VERB_PREV = '想做看买找办听猜说拿吃学记写读爬跳跑走飞躲逃受等忍抓抢吹够赶追演画唱卖修挡拦打洗带搬抬举去回进出过住活睡帮'; // 来는 뺀다: 来得到能源는 얻다(dé). 来得到吗처럼 닫히면 위 가능보어 규칙이 잡는다
  const DE_WORD_PREV = '值记懂晓免显难心使落舍非认巴';
  const DEI_NEXT = '去来走做买等问看说吃睡用先再赶快回修靠';
  const ZHE_KEEP_NEXT = '名作称述书录眼手重陆力迷想';
  const DAI_NEXT = '了在着著多一上下不会久的到得三两几很';
  const DAI_NOT_PREV = '对等期招接款看虐优歧苛善亏宽薄慢';
  const ZHANG_PREV = '成生增涨助家校班队组首科部局县市院厅司董师';
  const ZHANG_NEXT = '大得出高胖辈老';
  const DE_PLAIN = 'de5~'; // 得 규칙의 마지막 처리: 근거 없이 de로 남긴 것. 점수표가 다시 본다
  const CHIEF_PREV = '村镇乡区营连排团军旅舰社所站厂店会处馆台行州省船机';
  const JIAO_SUBJECTS = ['数学', '语文', '历史', '物理', '化学', '音乐', '体育', '美术', '地理', '生物', '政治', '科学', '哲学', '文学', '经济', '编程', '写作', '绘画'];
  const JIAO_FIXED_PREV = '任执執请請受管调調说說家身训訓严嚴政示劳勞';
  const HUAN_NEXT = '钱款给书债清本回账贷';
  const HUAN_PREV = '归偿退奉交未';
  const JIAO_PREV = '睡午懒好大小补醒困晚';
  const JUE_NOT_PREV = '感知发自视直错幻听嗅味触先后警';
  // 着花·着地처럼 동사 뒤 조사 着 + 명사로도 읽히는 着 단어(拿着花·铺着地毯) — 앞이 이 글자일 때만 단어로 묶는다.
  const ZHAO_BLOCK = ['着花', '着地', '着手', '着衣', '着色', '着眼', '着力', '着墨', '着劲', '着床', '着笔', '着棋', '着边', '着意', '着落', '着处', '着然', '着数', '着法', '着恼', '着魔', '着重', '着实'];
  const ZHAO_WORD_NEXT = '手想陆迷重力眼装火凉急';
  // 着眼于(착안하다)·有着落/没着落(행방·결말)은 앞 글자가 뭐든 zhuó — 앞 글자 목록(ZHAO_PREV)으로는 应着眼于·更着眼于·有了着落를 다 못 담는다
  const ZHAO_OK = (w, s, i) => (w === '着眼' && s[i + 2] === '于') || (w === '着实' && has('不让令叫很是费有可太非相够挺精惊没讲激厌武', s[i + 2] || '')) || (w === '着落' && (has('有没无', s[i - 1]) || (s[i - 1] === '了' && s[i - 2] === '有')));
  const ZHAO_PREV ='别不太很真怕免莫勿要容易我你他她它们为始即先才并正已须';
  // 为人 + 类·们·工·家… 는 "사람을 위해"(为人类·为人工智能) — 为人正直·为人处世의 wéirén이 아니다
  const WEI_REN_WEI4 = '服民类们工家才员口群士机';
  const WEI4_NEXT ='了什何谁此着我你您他她它咱汤玛';
  // 背来背去는 업다(bēi)가 기본이지만 앞에 외우는 대상이 오면 bèi(课文背来背去还是记不住)
  const BEI_RECITE = /课文|课本|单词|生词|诗|台词|公式|答案|(?:^|[^秘])书(?!包)/;
  const WEI2_VERB_BEFORE = /(?:封|组建|确立|升级|升格|宣传|归结|转型|设立|扩展|降低|减少|缩短|延长|尊|奉|拜|推举|推选|判|(?:^|[^计规])划|改建|晋级|整合|合并|拆分|细分|转变|转换|演变|更名|改名|蜕变|转化|修改|改编|归纳|扩大|缩小|增至|被指|泛指|特指|意指|专指|传|定性|定位|减弱)$/;
  const WEI4_PREV = '我你他她它们咱要能会可该应将在';
  const WEI2_PREV = '成称以认作视行较极人分质换加疑';
  const DI_NOT_PREV = '大土天当本外各此场内高低空陆基阵';
  const DI_NEXT = '说看笑问走跑站坐哭喊叫想做拿放打写读吃喝来去回向进出';
  // 副词 地(de)는 앞 글자가 형용사·부사로 끝나 목록으로 못 잡는다 → 장소 명사 쪽(앞 글자 목록·뒤 글자 목록)을 막고 나머지를 de로 읽는다.
  // 뒤 글자 목록은 사전에 단어가 있으면 거기서 먼저 잡히므로 단어가 없는 것만 둔다(地段·地标·地瓜 등).
  const DI_ADV_BLOCK_PREV = '驻把着耕扫拖满雪泥山胜营余随奥印海圣爹片块的某产遍心境田林墓领福原就异宝湿荒沙盆拔席涂无之泽民极溪绿殖该乌瓜安工段寒覆质弹在边占';
  const DI_ADV_BLOCK_NEXT = '方图铁区球址震点位面下上理板带步道毯毡狱产盘貌基雷主名皮牢窖壳幔层儿标瓜精段的是域里';
  const DI_ADV_UNIT = ['似地', '忽地', '怎地', '特地', '猛地', '蓦地', '系统地', '伤心地'];
  // 부사 + 地 + 동사가 地点·地下·地形 같은 명사와 겹친다. 앞뒤의 부사·동사 단서가 함께 있을 때만 de.
  // 기존 点·下·形·理·道·图의 단서는 뉴스·위키·TED 38만 문장에서 확인한 것.
  const DI_ADV_END = /(?:迅速|快速|及时|逐步|逐渐|稳步|大力|彻底|严格|充分|依法|有序|有效|全面性|全面|积极|扎实|切实|不断|准确|顺利|成功|直接|主动|自动|轻易)$/;
  // 부사 地 + 여는 따옴표(正确地“走进”). 앞 단어의 품사로만 갈려(研究地「香港」·背地“妥协”는 곳·명사) 지명 앞에 오지 않는 부사·형용사만 둔다.
  // 뉴스·위키·TED에서 X地가 거의 늘 부사인 말이다. 秘密·自然·研究·注册처럼 곳을 꾸밀 수 있는 말은 넣지 않는다
  const DI_QUOTE_ADV = /(?:正确|简单|更[好多快]|越多|过[早多]|成功|明确|错误|真正|明智|高兴|勇敢|大胆|间接|清楚|清晰|认真|容易|仔细|强烈|深刻|合理|必要|犹豫|避免|自禁|自觉|夸张|傲慢|公开|公平|严格|严厉|严肃|骄傲|乐观|客观|主观|详细|生动|形象|热烈|猛烈|激烈|耐心|冷静|盲目|诚实|坦率|疯狂|痛苦|忠实|顽强|单纯|和谐|胡乱|适度)$/;
  const DI_ADV_VERB = { '道': '出了来破歉明', '图': '谋', '理': '解了顺清', '形': '容成', '点': '燃头击名了亮', '下': '降载达滑来去了定沉' };
  function _diAdvVerb(s, i) {
    const before = s.slice(Math.max(0, i - 3), i).join('');
    const tail = s.slice(i + 1, i + 6).join('');
    const adv = (i > 1 && isHan(s[i - 1]) && s[i - 1] === s[i - 2] && s[i - 1] !== '本') || DI_ADV_END.test(before);
    // 适当·恰当 + 地 + 동작: 当地·地点·地区 같은 장소 명사에 적용하지 않는다.
    if (/(?:适当|恰当)$/.test(before) && /^(?:排便|调整|安排|处理|使用|集中|增加|减少|控制|分配|延长|缩短|休息|提高|降低|说明|解释|表达|回答|运用|补充|限制|减轻|修改)/.test(tail)) return true;
    // 不断地主动尝试: 地主 + 动员·动作·动脉와 겹치지 않게 主动 뒤 동작까지 확인한다.
    if ((adv || /(?:持续|自觉)$/.test(before)) && /^主动(?:尝试|联系|沟通|提出|承担|配合|参与|回应|争取|寻求|提供|询问|学习|帮助|申请|说明|接受|改进|探索|采取)/.test(tail)) return true;
    // 下沉(가라앉다)과 地下沉积·地下沉降(지하 명사)을 가른다.
    if (/^下沉[积降井淀]/.test(tail)) return false;
    const after = DI_ADV_VERB[s[i + 1]];
    return adv && !!after && has(after, s[i + 2] || '');
  }
  const DI_COMMA_PREV = '反幸运然';
  const DANG_NOT_NEXT = '时地天年初场前即晚面家然局今务中真选事下上着';
  const DANG4_NOUN_RE = /^(?:(?:生日|圣诞|结婚|新年)?礼物|午餐|午饭|早餐|早饭|晚餐|晚饭|点心|零食|诱饵|饵|柴火|教鞭|榜样|抹布|借口|耳边风)(?![时间的])/;
  const CHONG_NEXT = '新复演建返叠播逢温组写做修整婚来';
  const ZHONG4_NEXT = '奖毒弹风暑计标选意枪伤';
  // 重燃战火·重归故里·老调重谈의 重(다시)은 chóng. 기본값이 zhòng이라 "뒤가 다시 할 수 있는 동작"일 때만 바꾼다. 뒤 글자가 명사·다른 단어의 머리면 뺀다(重燃油·重画面·重录用·重选手)
  const CHONG_VERB = /^(?:燃(?![油料机气])|归|走(?!势)|夺|划|画(?![面质风技图])|唱(?!功)|铺|刻(?!画)|铸(?!锻)|聘|录(?![用取])|选(?![手拔材题])|谈(?!判技)|订(?!单)|议(?!程)|树(?!种|木)|焕|掌(?!声)|覆(?!盖)|临(?!床)|遇|拍|登|听(?![众取讲力])|译|萌|圆|诉|看(?=[了一遍这那]|以前)|踏|投(?!资)|提(?=[旧往此这当])|施(?=故)|犯(?=[错这前同此])|见(?=光明|天日)|上(?=[0-9]|井冈|舞台|战场|一)|放(?![在到下大松弃宽]|一[边旁]))/;
  // 분할에서 重가 앞말에 붙으면(过重·注重·比重·沉重) 거기서 말이 끊긴다: 伤势过重|走不动了. 通过|重划·不过|重走는 갈라져 나와 그대로 다시로 읽는다.
  // 분할이 못 묶는 형용사 重(很重·口味重·伤重)는 앞 글자로, 走不动·放得下 같은 가능 보어는 重가 앞 문장의 서술어라 뒤 꼴로 막는다. 重画技轻内容은 중시하다(年轻의 轻은 아니다)
  function _doAgain(s, i) {
    const n = s[i + 1] || '', p = s[i - 1] || '';
    if (n === '施' && has('技伎', p)) return true;
    const after = s.slice(i + 1, i + 12).join('').split(/[，。；：！？,.;:!?]/)[0];
    if (!CHONG_VERB.test(after) || /^.[不得]/.test(after) || /^.{0,4}[^年]轻/.test(after)) return false;
    if (/(?:[更最很太较越轻失增伤病]|[^积消]极|伤势|病势|口味|之)$/.test(s.slice(Math.max(0, i - 2), i).join(''))) return false;
    // 负重(짐을 지다)은 단어 표에 없어 负|重로 갈린다. 负가 홀로면 负重이고, 肩负·胜负처럼 앞말에 묶이면 重는 다시다. 背负는 표에 없어 따로 본다(后背|负重은 아니다)
    if (p === '负' && _loadWordSet() && _segAt(s, i - 1)[0] === i - 1 && !(s[i - 2] === '背' && _segAt(s, i - 2)[0] === i - 2)) return false;
    return !(_loadWordSet() && _segAt(s, i)[0] < i);
  }
  // 重说一遍·密码要重输처럼 일상 동사는 注重学习·只重发展(중시하다)과 겹쳐, 뒤에 횟수·수량이 오거나 절이 끝날 때만 다시(chóng)로 본다. 重打二十大板(호되게)이 있어 打는 횟수만
  const AGAIN_END = '(?:[了过]?(?:[一两三几][遍次回]|一下(?!子))|[了过]?一[个份张封条本件台杯碗]|给[我你他她]|[了吧吗呢啊]*$)';
  const AGAIN_DAILY = new RegExp('^(?:(?:说(?!教)|输|买|发|寄|填|洗|煮|练|背|抄|学|数|贴|换|剪|测|念|签|传|弄|搞|跑|交|切|炒|粘|下载|安装)' + AGAIN_END + '|打[了过]?[一两三几][遍次])');
  function _dailyAgain(s, i) {
    if (has('只偏轻輕负負举舉很太更最越不体體自', s[i - 1] || '') || (_loadWordSet() && _segAt(s, i)[0] < i)) return false;
    return AGAIN_DAILY.test(s.slice(i + 1, i + 12).join('').split(/[，。；：！？,.;:!?、“”"]/)[0]);
  }
  const ZHONG4_PREV = '打命射猜看击';
  // 重重的 + 무게 있는 물건(购物袋·箱子·行李·担子)은 zhòngzhòng. 重重的困难·包围·障碍(겹겹이)는 chóngchóng이라 뒤 명사 세 글자 안에 무게 있는 물건이 있을 때만 본다
  // 包는 包围·包装·包含 같은 동사 앞에서는 물건이 아니라 빼고 센다(他重重的包围着 chóngchóng)
  const HEAVY_THING = '袋箱行担盒桶锤石铁包';
  // 重五公斤·重九公斤처럼 重 뒤 수량이 무게 단위로 이어지면 zhòng. 重五·重九(명절)는 단어라 이 꼴일 때만 단어를 막는다
  function _weightAfter(s, j) { return /^[一二两三四五六七八九十百千万0-9.]+(公斤|千克|斤|克|吨|磅|kg)/i.test(s.slice(j, j + 7).join('')); }
  function _heavyAt(s, j) { for (let k = j; k < j + 3 && isHan(s[k] || ''); k++) if (HEAVY_THING.indexOf(s[k]) >= 0 && !(s[k] === '包' && has('围装扎抄含括容办罗', s[k + 1] || ''))) return true; return false; }
  // 휴가 假(jià)는 "휴가 종류 + 假"나 "请·休·度 + 기간 + 假"로 끝나고, 가짜 假(jiǎ)는 뒤에 가짜인 물건이 온다(补假牙·家庭假象). 그래서 뒤가 말끝이거나 이어 주는 말일 때만 휴가로 본다
  const JIA_KIND = /(?:[带有无半停]薪|育儿|探亲|家庭|生育|护理|哺乳|陪护|陪产|亲职|健康|年休|公休|[台打]风|[周天个修放休]长|[放休请]大|补|(?:^|[^控警公报宣广被原通诬劝预])告)$/;
  const JIA_SPAN = /[请休度放](?:了|过|完|好|到)?(?:[我你他她]们?)?(?:整整)?[一二两三四五六七八九十几半多0-9]+个?半?(?:次|天|周|星期|月|小时|年|会儿|上午|下午|晚上)的?长?$/;
  const JIA_AFTER = '和及与或后前的等制政较并去回了休共在期延给要都也没还就来陪是只';
  // 打了两年假官司·戴了十年假牙: 年假(연차)가 아니라 기간 + 가짜 물건. 休了两年假처럼 쉬는 동사가 있거나 뒤가 말끝·이어 주는 말이면 휴가다. i는 假 자리
  function _yearsFake(s, i) {
    return has('一二两三四五六七八九十几半多0123456789', s[i - 2] || '') && isHan(s[i + 1] || '') && !has(JIA_AFTER, s[i + 1]) && !/[请休放]/.test(s.slice(Math.max(0, i - 6), i).join(''));
  }
  function _isLeave(s, i) {
    const n = s[i + 1] || '', before = s.slice(Math.max(0, i - 14), i).join('').split(/[，。；：！？,.;:!?]/).pop();
    if (JIA_KIND.test(before)) return !isHan(n) || has(JIA_AFTER, n);
    return JIA_SPAN.test(before) && (!isHan(n) || has('去回了休就在来后没陪', n));
  }
  const BEI1_NEXT = '着著负包起';
  // 背上书包(bēi, 메다). 后背·马背처럼 앞이 몸·짐승이거나 背上的行李처럼 的가 끼면 "등 위"라 bèi
  const BEI_BACK_PREV = '后手脊靠违的马牛驼象鱼龟椅足角机车其弓在';
  const BEI_ONTO = /^[了着]?(?:[一两]?个)?(?:书包|行囊|包袱|背包|行李)/;
  // 背上(지다·메다)와 "등 위"(bèi)는 글자가 같다. "등 위"는 장소라 뒤에 상태·동작(背上有伤疤·背上背着…)이 오고, 지다는 뒤에 바로 짐이 온다.
  // 背上 뒤 말이 장소 설명인 꼴(长了·贴着·了一层油·汗水往下流), 앞이 몸·짐승이거나 在…背上이면 등 위로 둔다. 背上的은 뒤가 빚·책임 같은 추상적인 짐일 때만 지다(妈妈背上的孩子는 등 위)
  const BEI_LOAD = '(?:债|贷款|负担|重担|赤字|亏损|罚款|责任|官司|处分|压力|[骂恶]名|名声|罪(?!犯|人)|标签|锅)';
  const BEI_LOAD_RE = new RegExp('^上(?:[^，。；！？、,. ]{0,12}?(?:' + BEI_LOAD + '|包(?![括含围装裹扎])|降落伞|篼)|的[^，。；！？、,. ]{0,6}?(?:' + BEI_LOAD + '|包袱))');
  const BEI_SPOT = new RegExp('^上(?:[汗血伤皮肌毛疤痣骨]|[长扛驮挂绑捆压有是没全都也还又很]|背[着了负]|.{1,2}着|了(?:药|年纪|一[层道片])|的(?![^，。；！？、,. ]{0,6}?(?:' + BEI_LOAD + '|包袱)))');
  const BEI_WILL = /(?:不得不|不至于|不致|不想|不愿意?|不肯|愿意|被迫|可能|必须|又|再|得|会|要|想)$/;
  const BEI_LEAVE = /^(?:就|便)?(?:出发|出门|上路|上山|上学|下山|离开|继续|往(?![下外])|赶|去|回家|走|跑(?!步))/;
  function _beiOnto(s, i) {
    if (s[i + 1] !== '上' || !isHan(s[i + 2] || '') || has('后手脊靠违马牛驼象鱼龟椅足机车其弓驴骡鹿羊狗猫的', s[i - 1] || '')) return false;
    const after = s.slice(i + 1, i + 20).join(''), before = s.slice(Math.max(0, i - 10), i).join('').split(/[，。；！？,.;!?]/).pop();
    if (BEI_SPOT.test(after) || /(?:^|[^正实现])在|[从到]/.test(before.slice(-6))) return false;
    if (s[i + 2] === '了' ? /[^，。；！？,.;!?\s]/.test(s[i + 3] || '') : BEI_LOAD_RE.test(after)) return true;
    if (BEI_WILL.test(before)) return true;
    // 메고 나서다(背上帐篷出发): 뒤에 명사(사전에 없는 물건은 품사 없는 토막)만 이어지다가 곧 길을 나선다
    if (!_loadWordSet()) return false;
    for (let j = i + 2, k = 0; k < 4 && isHan(s[j] || ''); k++) {
      if (k && BEI_LEAVE.test(s.slice(j, j + 4).join(''))) return true;
      const e = Math.max(j + 1, _segAt(s, j)[1]), pos = _wordPos.get(s.slice(j, e).join(''));
      if (pos && pos !== 'n' && !(k && e === j + 1)) return false;
      j = e;
    }
    return false;
  }
  // 밑줄(추측 표시)을 달지 않는 글자 — 7만 문장 대조에서 99% 넘게 맞았던 글자만. 간체 기준이라 種도 포함된다.
  // 西는 东西(경성)·西南(xī) 어느 쪽이든 규칙이 거의 다 맞는다. 着(著)는 zhe·zháo로 읽힌 자리만 뺀다(NO_MARK_READ) — zhuó 쪽은 밑줄을 남긴다.
  // 干·处·假는 회화(Tatoeba)에서는 99%였지만 뉴스·위키·강연에서는 6~8% 틀려(等地·两地의 de, 售楼处·归处의 chù, 假新闻의 jiǎ), 틀리는 방향의 읽기에만 밑줄을 단다(아래 NO_MARK_READ). 地는 읽기가 갈리는 폭이 커서 늘 단다.
  // 乾이 干(gān)으로 바뀌지 않고 qián으로 남는 뒤 글자: 乾隆·乾坤·乾卦·乾清宫·乾元·乾陵
  const QIAN_KEEP = '隆坤卦清元陵';
  // 乾东五所·乾西二所·乾东、西五所(자금성 전각). 晒乾东西와 겹치지 않게 "수 + 所"까지 본다
  const QIAN_HALL = /^(?:东、西|[东西])[一二三四五]所/;
  // 康乾盛世·康乾以来(강희·건륭). 健康乾淨·安康乾果의 乾은 干(gān)이라 뒤가 시대를 말할 때만
  const _kangQian = (s, i) => s[i - 1] === '康' && !has('健安小', s[i - 2] || '') && has('盛以年之时時两兩三嘉雍宗', s[i + 1] || '');
  // 米勒进球·辛德勒进入(이름)와 绳子勒进手腕(조이다): 앞이 음역 글자이고 뒤가 몸·살이 아닐 때만 이름
  const _leName = (s, i) => has('德特米穆席施凯布缪塞库伯韦拉齐海毛泰贝阿巴菲惠舒哈', s[i - 1] || '') && !/^进了?(?:去|来|里|肉|皮|脖|身|胳|腿|腰|指|骨|手(?!术|球))/.test(s.slice(i + 1, i + 5).join(''));
  const _qianKept = (next, rest) => has(QIAN_KEEP, next) || QIAN_HALL.test(rest);
  // 分·子·降·心·哪·吵·摒·曲은 정한 꼴만 바꾸는 좁은 규칙이라, 규칙이 생겼다고 나머지 자리에 밑줄이 늘지 않게 둔다.
  // 将·参·划(엄격 리스트 검수로 규칙을 넣은 글자)는 규칙이 맞는 자리가 대부분이라 규칙이 읽은 결과에는 밑줄을 달지 않는다(번체 將參劃 포함). 儿은 타토에바 6.6만 문장에서 밑줄 47곳이 전부 맞았고 이름·지명은 제외 목록이 이미 거른다
  const NO_MARK = '意手的汗兴蒙通舍哄圈担率钉扒中背重量种了柏西佛颇脏缝空载将將参參划劃喝把甚度豁儿分子降心哪吵摒曲和散磨屏折哦哟弄哇拧嗯咯囤没沒神朝';
  // 규칙이 없어 g가 안 붙지만 기본 읽기가 자주 틀리는 다음자 — 단어 표에 안 걸리고 기본 읽기로 남은 자리만 밑줄로 확인을 부탁한다(읽기는 안 바꾼다).
  // 背·空은 NO_MARK(규칙이 맞는 자리)여도 여기선 단어에 안 걸린 자리라 밑줄을 단다. 降은 뺐다: 降温·降幅·降雪(5곳 밑줄 전부 jiàng)처럼 뉴스에서 xiáng은 投降·降服 단어로 묶인다.
  // 调·圈·曲: 외부 시험 2회에서 밑줄 없이 틀린 자리가 모두 단어 밖 기본 읽기였다(调图 tiáo·圈舍 juàn·曲径 qū). 步调·基调·格调처럼 앞이 곡조·논조 명사 글자인 调와 选调生은 diào가 확실해 뺀다
  const WEAK_DEFAULT = '结背扎空模朴兴奔担调圈曲睪';
  const WEAK_DIAO_PREV = '步基格色论高低声曲腔民语强单音笔选';
  const WEAK_KEEP_WORD = ['背着'];
  // 읽기가 이것일 때만 뺀다 — 6·4·3·2·1·5번 리스트 밑줄 2,300자리를 읽어 이 읽기가 맞았던 글자(行 xíng·还 hái·huán·只 zhī 量词·场 chǎng·待 dāi·着 zháo·为 wéi·弹 tán·觉 jiào). 단 还了·还给·还回·还到, 还 바로 뒤가 대명사인 꼴(还我那本书 vs 他还你好)·쉼표 앞(절 끝은 huán이 거의 맞지만 문장 끝보다 덜 확실)은 huán/hái가 갈려 밑줄을 남긴다
  const NO_MARK_READ = { '露': ['lu4'], '晕': ['yun1'], '暈': ['yun1'], '发': ['fa1', 'fa4'], '任': ['ren4', 'ren2'], '行': ['xing2'], '还': ['hai2', 'huan2'], '只': ['zhi1', 'zhi3'], '场': ['chang3'], '待': ['dai1'], '着': ['zhao2'], '著': ['zhao2'], '为': ['wei2'], '弹': ['tan2'], '好': ['hao3'], '结': ['jie2'], '扎': ['zha1'], '挨': ['ai1', 'ai2'], '觉': ['jiao4'], '切': ['qie1'], '勒': ['le4', 'lei1'], '处': ['chu4'], '假': ['jia3'], '干': ['gan1'], '相': ['xiang1'], '鲜': ['xian1', 'xian3'], '个': ['ge4', 'ge5'], '过': ['guo4', 'guo5'], '数': ['shu3', 'shu4'], '曾': ['ceng2', 'zeng1'], '单': ['dan1', 'shan4'], '解': ['jie3', 'jie4'], '仇': ['chou2', 'qiu2'], '朴': ['piao2'], '区': ['qu1', 'ou1'], '查': ['cha2'], '华': ['hua2', 'hua4'], '藏': ['cang2'], '塞': ['sai1'], '耶': ['ye1', 'ye2'], '沈': ['chen2', 'shen3'], '教': ['jiao4'], '冲': ['chong1'], '转': ['zhuan3'], '涨': ['zhang3'], '钻': ['zuan4'], '差': ['cha4'], '闷': ['men4'], '漂': ['piao4', 'piao3'], '撒': ['sa1'], '挣': ['zheng1'], '卡': ['ka3'], '剥': ['bo1'], '粘': ['zhan1'], '炸': ['zha4'], '吐': ['tu3'], '扇': ['shan4'], '挑': ['tiao1'], '嚼': ['jiao2', 'jue2'], '看': ['kan4'], '调': ['diao4'], '传': ['chuan2'], '薄': ['bao2'], '浑': ['hun2'] };

  // 以草为食·任命他为经理·选他为总统·化繁为简처럼 목적어를 사이에 둔 "A를 B로 삼다"의 为(wéi). 以便为·可以为·以上·以来는 제외.
  // 的가 끼면(以自己的孩子为傲) 다른 구문일 수 있어 为 뒤가 荣·傲·代价 같은 "삼는 대상"일 때만 본다.
  const WEI_AS_NEXT = '荣傲豪食基代目单燃武最榜酬出';
  // 误解为·理解为·译为(바로 앞 글자일 때만)도 wéi. 理解党中央为人民처럼 사이에 목적어가 끼면 wèi
  // 称他为·视健康为·喻为·敬为·订为처럼 "A를 B로 부르다·보다" 동사가 为 앞 3글자 안에 있으면 wéi. 电视·重视처럼 视가 단어 안에 든 말은 앞 글자로 거른다.
  function _weiCallFrame(s, i) {
    for (let j = i - 1; j >= 0 && j >= i - 7; j--) {
      const c = s[j];
      if (!isHan(c)) return false;
      if (j < i - 4) { if (c === '称') return true; continue; } // 称这些天体为: 称 뒤 긴 목적어는 称만 본다
      if (has('称喻誉敬订', c) || (j === i - 1 && ((c === '解' && has('误曲理', s[j - 1] || '')) || c === '译')) || (c === '视' && !has('电重忽无近远透监鄙歧窥敌环俯电', s[j - 1] || ''))) return true;
    }
    return false;
  }
  // 为 뒤가 숫자·수량이면 수치 서술(비율이 20%이다·총합은 3이다)이라 wéi. 他为三个孩子처럼 앞이 사람이면 wèi.
  // 절 첫머리 为 + 历史·近X年来·…以来 + 最高·最低(~이다). SURE는 最X 뒤 짧은 명사 하나에서 절이 끝나는 꼴만 — 그 밖은 읽되 밑줄
  const WEI_RECORD = /^(?:历史|有史以来|近[^，。；！？,.;!?]{0,4}年来?|[^，。；！？,.;!?]{1,12}以来)[^，。；！？,.;!?]{0,6}(?:最高|最低|新高|新低|最大|最小|最多|最少|最好|最差|之最|峰值)/;
  const WEI_RECORD_SURE = new RegExp(WEI_RECORD.source + '(?:的?[^，。；！？,.;!?的]{1,4})?(?:[，。；！？,.;!?”）)]|$)');
  const WEI_NUM_NEXT = '0123456789０１２３４５６７８９零二三四五六七八九十百千万两';
  // '时间为' 뒤가 시각·기간만으로 절이 끝나는 꼴(至·到·— 로 이은 꼴 포함). 뒤에 말이 이어지면 为晚上自习的学生·为每位学生처럼 수혜자(wèi)일 수 있다 — 해 주는 동사는 끝없이 나와 목록으로 못 거른다
  const WEI_TIME_NUM = '[0-9０-９零一二三四五六七八九十两百]+';
  const WEI_TIME_ATOM = '(?:每[天日周月年]?|本周[一二三四五六日天末]?|本[月年]|次日|当日|公元|周[一二三四五六日天末]|[早晚](?:上|间)?|上午|下午|中午|凌晨|[0-9０-９]{1,2}[:：][0-9０-９]{2}|' + WEI_TIME_NUM + '(?:[-－~～]' + WEI_TIME_NUM + ')?\\s*(?:个半?)?(?:年|月|日|号|天|周|小时|分钟|世纪|点(?:半|' + WEI_TIME_NUM + '分)?|时(?:' + WEI_TIME_NUM + '分)?)半?)';
  const WEI_TIME_SPAN = '(?:' + WEI_TIME_ATOM + '\\s*)+';
  const WEI_TIME_END = new RegExp('^\\s*' + WEI_TIME_SPAN + '(?:(?:至|到|—+|-|－|~|～)\\s*' + WEI_TIME_SPAN + ')*(?=[，。；、：！？,.;!?（）()”"」』]|$)');
  // 为 + 수량에서 절이 바로 끝나는 꼴(为一年，·为百分之十。). 뒤에 말이 이어지면 为三个孩子辅导처럼 wèi일 수 있다. 단위를 목록으로 두는 건 人服务 같은 말을 단위로 삼키지 않으려고
  const WEI_QTY_UNIT = '(?:(?:[万亿萬億])?(?:美元|港元|欧元|歐元|日元|元人民币|元人民幣|元|美分|英[镑鎊磅])|个月|個月|个百分点|個百分點|小时|小時|分钟|分鐘|摄氏度|攝氏度|立方米每秒|平方公里|平方英里|平方米|平方呎|平方英呎|平方公尺|方呎|立方米|公里[/／]小[时時]|公里|千米|厘米|毫米|公尺|公呎|公分|公斤|公[顷頃]|公[噸吨]|英亩|海里|英里|英尺|英寸|尼特|兆瓦|瓦|伏特|安培|人次|[岁歲](?:男子|女子|男童|女童|男性|女性)?|[个個名人位户戶家米吨噸克年月日天周秒次倍度℃亩間间座层層种種类類项項条條辆輛架件套所宗例起分成张張台臺席部段栋棟页頁字]|°[CF]?|[A-Za-zμ/]+)';
  const WEI_QTY_END = new RegExp('^(?:约|約|近|超过|超過)?(?:百分之?)?[-−－负負]?[0-9０-９零一二三四五六七八九十百千万亿萬億两兩几幾多余餘数數点點.,:：%％~～\\-—至到 ]+' + WEI_QTY_UNIT + '?(?:左右|以上|以下|之间|之間|之多|不等)?\\s*(?=[，。；、：！？,.;!?（）()”"」』]|$)');
  // 수량 규칙이 wéi로 읽었지만 절이 이어져 확신이 없는 자리(밑줄). 읽기를 wèi로 바꾸지 않는 건 이어지는 꼴도 대부분 wéi(长度为10分钟的短片)라서다
  // 수량 + 수혜자/미래 일정 + 동작으로 절이 끝나는 경우만. 提供服务的公司 같은 수식절 제외.
  const WEI_QTY_PURPOSE = /^[0-9０-９零二三四五六七八九十百千万亿两]{1,10}(?:(?:个|名|位)(?:孩子|学生|客户|老人|患者|居民|用户)(?:辅导(?:功课|作业)|提供(?:服务|帮助|支持)|做饭)|(?:天|周|个月)后的(?:考试|比赛|会议|活动)(?:做|作)准备)(?:[，。；！？,.;!?]|$)/;
  const _openQty = new WeakMap();
  // 发展·公布·申报은 명사로도 흔해(经济发展为…提供·公布为民办实事清单) 앞 부사나 뒤 지정 말이 있을 때만 "~이 되다"로 본다
  function _weiBecame(before, after) {
    if (/(?:此后|随后|后来|已经|已|逐渐|逐步|最终|进而)发展$/.test(before)) return true;
    if (/(?:公布|申报)$/.test(before)) return /^(?:第[一二三四五六七八九十]+批|全国重点|世界[^，。；]{0,4}遗产|[国省市县]级)/.test(after);
    return /驯化$/.test(before);
  }
  function _weiObjectFrame(s, i, n) {
    if (has('了什何谁', n)) return false;
    // 以他为首，为学员提供指导: 아래 탐색은 i-2부터라 为 바로 앞의 절 부호를 건너뛴다. 뒤 절에 해 주는 동사가 있을 때만 막는다 —
    // 以升降量计算，为加拿大第7大机场(~이다)는 쉼표 너머의 以로 wéi가 맞게 나오던 꼴이다
    if (/[，。；！？,.;!?]/.test(s[i - 1] || '') && /^[^，。；！？,.;!?]{1,24}?(?:提供|带来|帶來|创造|創造|做出|作出|贡献|貢獻|服务|服務|奠定|培养|培養)/.test(s.slice(i + 1, i + 30).join(''))) return false;
    let hasDe = false;
    for (let j = i - 2; j >= 0 && j >= i - 9; j--) {
      const c = s[j];
      if (!isHan(c)) return false;
      if (c === '的') { hasDe = true; continue; }
      if (c === '以') return !has('便及至来上外后前下内为所可足', s[j + 1]) && !has('所可足难', s[j - 1] || '') && (!hasDe || has(WEI_AS_NEXT, n));
      if (hasDe) continue;
      if (j >= i - 3 && (c === '选' || (c === '命' && has('任被特委', s[j - 1] || ''))) && s[j + 1] !== '择') return true;
      if (j >= i - 4 && c === '化' && !has('文变转进强软老教净', s[j - 1] || '')) return true;
    }
    return false;
  }

  // 我还你(钱)·你还我一个: 还 바로 뒤가 대명사이고 그 뒤가 끝/부호이거나 钱·书·一 같은 "돌려줄 것"이면 huán. 他还你好·我还你妈처럼 그 밖이면 hái.
  // 没还我的书: 没 뒤 还 + 대명사 + 的("아직 안 돌려준")도 huán — 他还没还我처럼 문장 첫 还(还没)는 해당 없음.
  // 还了 + 대명사(我还了他一百块钱)도 같은 틀 — 단 还了解처럼 了가 다음 글자와 한 단어면 제외.
  // 调一下音量·把亮度调一下(기기 설정을 맞추다 tiáo). 목적어 없는 调一下와 调一下人手·监控·档案(옮기다·꺼내 오다)는 diào라
  // 설정 낱말이 같은 절에 있을 때만 잡는다. 声调·空调 같은 명사의 调는 뺀다(声音调一下는 声音이라 남긴다)
  const SETTING = '(?:音量|声音|亮度|温度|音质|画质|焦距|色温|语速|闹钟|空调)';
  const TIAO_AFTER = new RegExp('^(?:了?一下|下|一调|了?一点|一?点儿?)?' + SETTING + '(?!记录|监控|数据|录)');
  const TIAO_BEFORE = new RegExp(SETTING + '[^，。；：！？,.;:!?]{0,4}$');
  function _tiaoSetting(s, i) {
    const p = s[i - 1] || '';
    if (has('空声强单曲格基语腔论笔色', p) || (p === '音' && s[i - 2] !== '声')) return false;
    const after = s.slice(i + 1, i + 8).join('');
    return TIAO_AFTER.test(after) || (/^(?:一下(?!子)|一调|一点)/.test(after) && TIAO_BEFORE.test(s.slice(Math.max(0, i - 8), i).join('')));
  }
  // 갚다·돌려주다(huán). 목적어 앞에 这笔·那本이 끼거나(还这笔钱), 还不起·还得起 꼴이거나, 还不还로 묻는 자리.
  // 还这么多钱·还不起床·怎么还不还钱(아직도 안 갚는다)의 앞 还는 hái라 뒤에 오는 말이나 물음 단서까지 본다
  const HUAN_MONEY = '(?:钱|款|债|账|帐|贷|房贷|车贷|网贷|贷款|欠款|借款|房款|车款|本金|利息|本息|月供|房租|信用卡|人情|花呗)';
  const HUAN_LOAN = new RegExp('^了?(?:[这那]|[这那]?[0-9一两二三四五六七八九十几]+)笔[^，。；！？,.;!?都也]{0,6}?' + HUAN_MONEY + '(?!款|都|也)');
  const HUAN_SUM = /^[这那]?[0-9一二两三四五六七八九十百千万亿几多]+(?:块|元|美元|欧元|日元|港元)的(?:债|贷款|欠款|借款)/;
  // 还这本书。: 지시어 + 물건으로 절이 끝난다. 还那个样子·还那套老办法(여전히)·还这本书都没看完은 양사나 뒤의 서술로 빠진다
  const HUAN_THING = /^了?[这那](?:些(?=书|钱|东西|债|衣服|工具)|[一两二三四五六七八九十几]?[本把张件辆部台支盘])[^，。；！？,.;!?没不都也就是在有很太]{1,6}?(?:[吗吧呢了]|的时候)?(?![一-鿿])/;
  const HUAN_ABLE = new RegExp('^[不得][起清完上](?:了?(?:[这那][些个一]?笔?|[一两几]笔)?(?:银行|高利|巨额|他|你|我)?的?' + HUAN_MONEY + '|的(?:人|' + HUAN_MONEY + '))');
  const HUAN_ABLE_END = /^[不得][起清完上][了吗吧呢的]{0,2}(?![一-鿿])/;
  const HUAN_OWED = /钱|债|贷|欠|借|利息|月供|信用卡|人情/;
  // 뒷말만으로 돌려주다·갚다가 정해지는 굳은말. 还押着证件·还押三天工资·还以颜色区分·还珠宝首饰·还息事宁人은 부사 还라 뒤까지 본다
  const HUAN_FIXED = /^(?:押(?:候[审讯]|监|看守所|在囚|至|(?:半|[0-9一二两三四五六七八九十]+个?)[年月天日](?![一-鿿])|(?![一-鿿]))|柙|息(?:不还本|宽限|(?![一-鿿]))|(?:政|之)[于於]|以颜色(?:看看|(?![一-鿿]))|施彼身|珠(?:格格|楼主|洞))/;
  const HUAN_EYE = '血德'; // 以血还血·以德还德(以牙还牙·以眼还眼은 단어 표에 있다). 한 글자를 아무거나 받으면 以后还后悔·所以我还我行我素가 걸린다
  function _huanFixed(s, i) {
    const after = s.slice(i + 1, i + 10).join('');
    if (HUAN_FIXED.test(after)) return true;
    const p2 = s.slice(Math.max(0, i - 2), i).join('');
    if (/^(?:退[耕牧田]|还林)$/.test(p2) && has('草湿湖林牧', s[i + 1] || '')) return true;
    if (/^(?:[终誓]不|不复)$/.test(p2) && /^[”」』’"]/.test(after)) return true; // “不破楼兰终不还”. 닫는 따옴표 말고 다른 부호는 이미 huán
    if (s[i - 2] === '以' && s[i - 1] === s[i + 1] && has(HUAN_EYE, s[i - 1])) return true;
    return s[i - 3] === '以' && !has('可所难', s[i - 4] || '') && isHan(s[i + 1] || '') && s[i - 2] === s[i + 1] && s[i - 1] === s[i + 2]; // 以关税还关税
  }
  // 还+받는 사람+一个公道·以清白: 받는 사람이 이름씨로만 이어질 때. 还证明他清白·还赋予公民以自由는 동사가 끼어 빠진다.
  // 还报告一个真相처럼 이름씨로 적힌 동사와 안 갈리는 말(真相)은 넣지 않았다
  const HUAN_JUSTICE = /^(?:一个|以)(?:公道|清白)(?![一-鿿])/;
  function _huanJustice(s, i) {
    if (!/公道|清白/.test(s.slice(i + 1, i + 14).join('')) || !_loadWordSet()) return false;
    for (let q = i + 1, k = 0; k < 5; k++) {
      if (k && HUAN_JUSTICE.test(s.slice(q, q + 5).join(''))) return true;
      if (!isHan(s[q] || '')) return false;
      const end = _segAt(s, q)[1], w = s.slice(q, end).join('');
      if (!/^[nr]$/.test(_wordPos.get(w) || '') && !(k && (w === '的' || (w.length === 1 && !_wordPos.get(w))))) return false;
      q = end;
    }
    return false;
  }
  function _huanRepay(s, i) {
    const after = s.slice(i + 1, i + 18).join('');
    const before = s.slice(Math.max(0, i - 16), i).join('');
    if (HUAN_LOAN.test(after) || HUAN_SUM.test(after) || HUAN_THING.test(after) || HUAN_ABLE.test(after)) return true;
    if (HUAN_ABLE_END.test(after) && HUAN_OWED.test(before)) return true;
    // 还不还의 첫째·둘째 자리. 물음표로는 못 가른다: 你怎么还不还钱？(아직도 안 갚니)의 앞 还는 hái, 你到底还不还钱(갚을 거냐)는 부호가 없어도 huán
    const st = /^不还/.test(after) ? i : (s[i - 1] === '不' && s[i - 2] === '还' ? i - 2 : -1);
    if (st < 0) return false;
    const next = s[st + 3] || '';
    if (isHan(next) && !has('钱款债贷账书房车东这那我你您他她它给', next)) return false; // 雨到底还不还停·还不还是
    if (i === st + 2 && !isHan(next)) return true; // 怎么还不还…의 둘째
    const lead = s.slice(Math.max(0, st - 10), st).join('').split(/[，。；！？,.;!?]/).pop();
    if (/怎么|为什么|为何|为啥|干嘛|一直|至今|仍/.test(lead)) return false;
    if (/(?:到底|究竟|不管|无论|不知道?|问|想好)[^，。]{0,4}$/.test(lead)) return true;
    // 这钱你还不还·欠我的钱你还不还: 돌려줄 것이 앞에 나오고 주어가 你일 때
    return !isHan(next) && /(?:钱|款|债|贷|书|账|东西|[这那][本把张件辆笔].{1,4})[，,]?(?:你|您|你们)$/.test(s.slice(Math.max(0, st - 12), st).join(''));
  }

  // 在学校教什么课·在大学教一堂课: 教 바로 앞이 장소라 주어로 못 가르므로 뒤의 "가르칠 거리"로 본다.
  // 印度教什么时候传入처럼 종교 이름 끝의 教와 请教·任教·助教는 앞 글자로 뺀다
  const JIAO_WHAT = /^(?:什么(?!时候|时间|样)|哪(?:些|[一几]?[门个种])(?:课|科|语|年级|班|专业|学科)|哪(?:些|[一几]?门)|几(?:门|个班|年级|节)|[一两二三四五六七八九十几0-9]+[门堂节]课)/;
  const JIAO_PLACE = /(?:学校|夜校|[大中小]学|高中|初中|幼儿园|学院|[这那]里|[这那]儿|班里|班上|家里)$/;
  function _jiaoWhat(s, i) {
    const p = s[i - 1] || '';
    const after = s.slice(i + 1, i + 9).join('');
    if (JIAO_WHAT.test(after) && !has(JIAO_FIXED_PREV + '太度门嘛正尼火那个该派助早幼胎特职德宣礼求指赐见', p)) return true;
    // 学校教这些东西·学校教的数学
    return /^(?:[这那](?:些|门|个(?!训|会))|的(?![育师学]))/.test(after) && JIAO_PLACE.test(s.slice(Math.max(0, i - 3), i).join(''));
  }

  // 教(jiāo, 가르치다): 대상·과목 이름은 끝이 없어 목록으로 못 잡으므로 앞말(부사·조동사·대명사·사람 주어·在+장소)과
  // 뒷말(사람+서술어, 보어)로 본다. 종교 이름의 教와 教委·教官 같은 굳은말은 먼저 뺀다
  const JIAO_HAN = /^[㐀-鿿]/;
  // 执教·佛教처럼 분할이 한 단어로 묶는 말은 여기 없어도 된다
  const JIAO_FIXED_L = /(?:[主督耶兰皈拜回儒孔巫禅苯祅祆景梵罗黄密叛殉入传宣布护奉施执受求领管调惩劳胎早幼职诗礼新旧正身科文政特私家国该本此外神公高]|印度|穆斯林|萨满|摩门|摩尔门|锡克|真理|摩尼|耆那|伏都|巴哈伊|琐罗亚斯德)$/;
  const JIAO_FIXED_R = '科信士宗职派条廷团规务案改历庭研旨唆益母父程员友工具辅令龄谕坊籍仪门头官委协联资大习席民众子长权理牧座名袍省场范本典事培体卫图律费衣所内里外诫谱祖泽班';
  const JIAO_AFTER_TIME = /(?:[每今昨明前后当整][天日晚周年月]|[上下][午周]|以前|从前|现在|[一二两三四五六七八九十几半][天周年]|平时|周末|一辈子|时|时间)$/;
  const JIAO_AFTER_VERBAL = /(?:只|不|也|都|还|再|就|才|先|又|曾|曾经|常|经常|总|正在|在|已|已经|刚|将|会|能|能够|可以|可|想|要|需要|敢|肯|愿意|应该|该怎么|必须|得|来|去|开始|继续|坚持|负责|准备|打算|决定|尝试|帮|帮忙|帮助|替|给|让|用|靠|通过|为了|怎么|怎样|如何|谁|没|没有|所|被|地|亲自|亲手|手把手|相互|互相|自己|别人|我|你|他|她|它|您|们|咱|专门|直接|边|免费|义务|懂|喜欢|善于|擅长|是|同时|只是|并|和|及|或|关于|能力|具体|完全)$/;
  const JIAO_SUBJECT = /(?:妈妈|爸爸|爷爷|奶奶|哥哥|姐姐|教授|护士|专家|项目|视频|课程|书)$/;
  const JIAO_PERSON = /(?:人|人们|[^成会委党团议教]员|者|[学师考新女男先后招实留][生傅弟]|生们|员们|工|[农村市居牧难渔平网选]民|孩|孩子|孩子们|女孩们|儿童|少年|青年|老师|教师|徒弟|朋友|朋友们|[妹弟姐哥兄妈爸爷奶婶婆伯舅姑叔嫂]|阿姨|公公|外公|侄子|侄女|外甥|女儿|儿子|儿女|子女|双胞胎|夫妻|夫妇|妻子|丈夫|太太|家长|父母|父亲|母亲|[士新]兵|战士|水手|保姆|司机|客|手|女士|男士|小姐|妇女|妇|[男女]性|男女|同学|[同伙]伴|家属|老板|主妇|[企作]业?家|自己|彼此|对方|别人|大家|人类|机器|电脑|计算机|系统|动物|狗|医生|程师|手机|邻居|百姓|老百姓|群众|观众|客户|用户)$/;
  const JIAO_LOC = /(?:在|去|来|到|回)[^，。；！？、,. ]{1,9}$/;
  // 장소 단어의 끝 글자. 모르는 종교 이름(在曹洞教寺院)을 장소로 보지 않으려고 좁게 둔다
  const JIAO_LOC_END = /[校学院馆宫园里上中内外下厂店班部村县市区镇乡国京海州家场站室厅楼庄岛网边旁]$/;
  const JIAO_CHURCH_NEXT = /^(?:学校|医院|领袖|领导|牧师|成员|信徒|会员|会友|会众|人士|长老|同工|神父|弟兄|姊妹|教友|官员|要员|组织|活动|音乐|传统|历史|人物|老师|工作人员|发言人|后面|圣职|外的人|[的里内中和与及是在对也都将已会还就之法]|系统(?!如何|怎))/;

  function _isJiaoTeach(s, i) {
    if (!_loadWordSet()) return false;
    const sp = _segAt(s, i), word = s.slice(sp[0], sp[1]).join('');
    if (sp[0] !== i || (word !== '教' && word !== '教会')) return false;
    // [단어, 품사, 시작, 끝]. 문장 끝은 '$', 부호·숫자는 '|'
    const segment = q => {
      if (q < 0 || q >= s.length) return ['$', '$', q, q];
      if (!isHan(s[q])) return [s[q], '|', q, q + 1];
      const z = _segAt(s, q), w = s.slice(z[0], z[1]).join('');
      return [w, _wordPos.get(w) || '-', z[0], z[1]];
    };
    const prev = segment(i - 1), next = [];
    for (let q = sp[1]; next.length < 4;) { const z = segment(q); next.push(z); q = z[3]; }
    const before = s.slice(Math.max(0, i - 18), i).join(''), after = s.slice(i + 1, i + 19).join('');
    const start = !JIAO_HAN.test(before.slice(-1));

    // 대상: 뒤 단어를 이어 가며 사람으로 끝나는 곳을 찾는다
    let person = -1;
    for (let k = 0, acc = ''; k < 4; k++) {
      if (!JIAO_HAN.test(next[k][0]) || (k === 0 && next[k][0] === '的')) break;
      acc += next[k][0];
      if (JIAO_PERSON.test(acc)) { person = next[k + 1] && next[k + 1][0] === '们' ? k + 1 : k; break; }
      if (k > 0 && /^[vp]$/.test(next[k][1])) break;
    }
    const rest = person < 0 ? null : next[person + 1] || ['$', '$'];
    const ends = !!rest && /[|$]/.test(rest[1]);
    const verbAfter = !!rest && !/^(?:的|组织|团体)/.test(rest[0]) && (/^[vpdra-]$/.test(rest[1])
      || /^(?:如何|怎么|怎样|做|用|一|几|写|说|对|去|来|认|看|开|拉|包|打|和)/.test(rest[0]));
    // 教孩子数学처럼 배울 것이 바로 오는 꼴
    const nounAfter = !!rest && rest[1] === 'n' && !/^(?:学校|老师|中心)/.test(rest[0]);
    const verbal = JIAO_AFTER_VERBAL.test(before);
    // 老家·中国처럼 두 글자 이상 단어의 끝이면 家教·国教가 아니다
    const fixedL = JIAO_FIXED_L.test(before);

    if (word === '教会') {
      // 教会孩子坚强(가르쳐 알게 하다) ↔ 当地教会帮助孩子(교회): 사람과 서술어가 바로 이어지고 앞이 교회를 꾸미지 않을 때만
      if (person < 0 || /^[vp]$/.test(next[0][1]) || JIAO_CHURCH_NEXT.test(after.slice(1))) return false;
      if (/(?:的|在|由|向|与|对|给|该|这个|这座|这间|这些|那|各|当地|地方|基督|天主|徒|正教|像|兰|[东西南北]方|去|从|到|于|受|亚)$/.test(before) && !/(?:目的|关于|终于)$/.test(before)) return false;
      if (/(?:^|[^就而])是$/.test(before) || (fixedL && !/家$/.test(before))) return false;
      if (/^(?:太|很|非常|特别|十分|越来越)/.test(rest[0])) return false; // 咱们教会年轻人太少
      if (verbal || (prev[1] === 'd' && !/[少多]$/.test(before))) return verbAfter || nounAfter || ends;
      // 앞말이 약하면 限制教会老人院처럼 교회일 수 있어 명사가 이어지는 꼴은 받지 않는다
      return verbAfter && (start || (/[nv-]/.test(prev[1]) && !JIAO_LOC_END.test(before)));
    }

    if (fixedL && !(prev[0].length > 1 && /[家国外文]$/.test(prev[0]))) return false;
    const time = JIAO_AFTER_TIME.test(before);
    const subject = JIAO_SUBJECT.test(before) || (prev[0].length > 1 && JIAO_PERSON.test(prev[0]));
    const place = JIAO_LOC.test(before) && /^[nxr-]$/.test(prev[1]) && JIAO_LOC_END.test(prev[0]);
    const front = verbal || time || subject || place;
    if (/^[0-9]+(?:年级|[个名位]|岁|[门节堂]课)/.test(after)) return front || start;
    if (!JIAO_HAN.test(after)) return /(?:怎么|怎样|如何|自己|会|难|互相|相互)$/.test(before); // 该怎么教
    if (JIAO_FIXED_R.includes(after[0]) && (next[0][0].length === 1 || /^(?:职[员工]|工会|众人|务工)/.test(after))) return false;
    if (/^(?:的|和|与|及|等|之|是|在|有|也|而|或|于|其(?![他它余中])|以|则|对(?!方)|为|都|到(?!我)|日月|鞭|中(?!国|文|学|小|医|年|老)|导[师队团])/.test(after)) {
      return after[0] === '的' && /(?:所|被|里|准备|校|师|妈|爸|傅)$/.test(before); // 所教的
    }
    if (/^(?:不[会了好完动]|会了|完|好了|起来|起(?!义)|出(?:了|来|过)?[^售]|给(?!堂)|过|了|一[次遍个天]|晓|成了?|错|得)/.test(after) && (verbal || time || subject || start)) return true;
    if (person >= 0 && (front || start) && (verbAfter || nounAfter || ends)) return true;
    if (start || !/^[㐀-鿿]{2}/.test(after)) return false;
    // 과목·기술: 앞말이 강하면 무엇이 와도 가르칠 거리로 본다
    if ((verbal || place) && !/(?:是|和|及|或|并|被|让|给)$/.test(before)) return true;
    if ((time || subject) && (next[0][0].length > 1 || /^.年级/.test(after))) return true;
    return /^[^，。；！？的]{2,6}的(?:老师|教授|教练|师傅)/.test(after) && !/(?:有|是|为|和|及|或|并|的)$/.test(before); // 教钢琴的老师
  }

  function _huanPronounObject(s, i) {
    const le = s[i + 1] === '了' && s[i + 2] !== '解';
    if (le) i++;
    if (!has('你我他她它', s[i + 1] || '')) return false;
    const after = s[i + 2] === '们' ? s[i + 3] || '' : s[i + 2] || '';
    // 还我那本书·还你这个: 那/这 뒤가 양사일 때만 huán (那么·这样·那种 앞의 还는 hái일 수 있어 제외)
    const demo = has('那这', after) && has('个本些件张份笔', (s[i + 2] === '们' ? s[i + 4] : s[i + 3]) || '');
    const money = has('两二三四五六七八九十百千万', after) && /[块元钱万亿]/.test(s.slice(i + (s[i + 2] === '们' ? 3 : 2), i + 7).join('')); // 还了我五百块钱
    return after === '' || !isHan(after) || money || has('钱款债书本一个点些', after) || demo || (le && after === '的') || (after === '的' && has('书钱款债本', s[i + 3] || '')); // 还了他的书·还我的书
  }

  // 只 zhī(양사)로 읽는 앞 글자·동물 이름. 그 밖의 只는 zhǐ(부사)이고 밑줄을 달지 않는다.
  const ZHI_COUNT_PREV = '一二两三四五六七八九十几每半多万千百亿';
  const ZHI_VERB_PREV = '有是了养买抱拿抓画象';
  const ZHI_ANIMAL_NEXT = '猫狗鸟鸡鸭鹅羊鱼虫蚊猴兔熊鹿猪蝙鸽绵乌松梨';

  // 앞 글자 + 뒤 글자 단어가 다음 글자와 이어져야 할 말을 가로채는 꼴 — 단어를 묶지 않고 글자 규칙·기본 읽기에 맡긴다(年成과 같은 방식).
  // 讲了|当前·大家|当时·词典|当然, 没有|待在, 之|间隔着, 好|奇怪, 喝|酒吧, 忽略|了事实·发明|了无线电, 说|得出, 练习|得很, 之前|得分类, 出差|错, 营|中招募, 形|同行尸, 如何|处理, 天|分为 처럼 띄어쓰기상 앞 글자와 묶인 말이 뒤 단어의 첫 글자를 가로챈다.
  const isXZi = (p) => isHan(p) && !has('是在到于至从了放演炮', p); // 子 앞이 동사·전치사면 子时·子母炮의 子가 단어 첫 글자
  // 合作为客户服务·工作为了生活: 作为(zuòwéi)가 앞 단어 合作·工作의 끝 作을 가로채 wéi로 읽힌다. i는 作의 자리.
  // 符合作为·集合作为·组合作为(合이 앞 글자와 한 단어)·以工作为中心(以A为B)·合作为期·工作为主·第二份工作为备选은 작为가 맞아 제외한다.
  // 工作为는 뒤가 了·何·什…처럼 확실히 wèi 꼴일 때만 본다(工作为备选·工作为基础는 "~로 삼다"일 수 있다)
  const isHeZuoWei4 = (s, i) => {
    const x = s[i - 1] || '', n = s[i + 2] || '';
    if (has('期主', n) || /以[^，。！？,.!?；;]{0,14}$/.test(s.slice(Math.max(0, i - 16), i - 1).join(''))) return false;
    // 这项工作为企业提供了帮助: 为 + 대상(명사) + 提供·带来처럼 "~를 위해 해 준다"는 동사가 곧 따라오면 wèi
    if (x === '工') return has(WEI4_NEXT, n) || /^[^，。！？,.!?；;]{1,6}?(?:提供|带来|创造|服务|贡献|争取)/.test(s.slice(i + 2, i + 12).join(''));
    return x === '合' && !has('符集整融结配联组综混吻契迎闭切适聚汇化缝', s[i - 2] || '');
  };
  // 应 뒤가 곧바로 조동사·부사·동사로 시작하면 "~해야 한다"의 yīng이다(应该·应当(当事人은 제외)·应尽快·应满足…). 응하다(yìng)는 주체 명사가 곧바로 온다
  const YING_VERB_LEAD = /^(?:该|当(?!事)|邀|尽|立|马上|先|再|也|都|还|要(?!求)|可|得|会(?!议)|能(?!源)|首先|必|须|需|不|没|将|已|即|仍|只|一定|务|满足|符合|达到|提出|遵|按|执行|落实|实现|完成|接受|考虑|尊重|听取)/;
  const YING_SUBJECT_END = '方国府部会院局署委厅人者长团社所馆校司户';
  // 得到·得出来 뒤가 절 끝(문장부호·끝·吗)이면 목적어가 없다 — 可能得到 7처럼 숫자·공백이 이으면 목적어가 있는 획득이라 닫힌 것이 아니다
  const clauseEnd = (c) => c === '' || /[，。！？、；：,.!?;:）)”"]/.test(c) || has('吗吧呢啊么', c);
  const WEI2_YI_NEXT = /^(?:研究对象|背景|基础|核心|重点|目标|依据|前提|导向|契机|宗旨|中心|主|例|原型|蓝本|题材|素材|载体|纽带|切入点|故事线索|布景|参照|样板|榜样|标杆|范本|模板|模型)/;
  // 以…为由·为名·为代表처럼 뒤에 무엇이 와도 "~으로 삼다"인 말. 为由于·为名人·为代表们은 "~를 위해" 쪽이라 뺀다
  const WEI2_YI_ANY = /^(?:由(?!于)|名(?![人家师校利单额山城企])|题(?![字词])|代表(?![们团])|抓手)/;
  // 뒤가 끝·的일 때만 받는 말 — 以为单位骗取财物·长期以来为乐坛처럼 글자가 이어지면 "~를 위해"일 수 있다
  const WEI2_YI_END = /^(?:指引|基础|依据|载体|标志|标准|代价|戒|鉴戒|鉴(?![定别])|原则|特色|特点|目的|单位|对象|乐|祖)(?=[的，。；、：！？）)”"」』》,.;:!?]|$)/;
  // “两重”“两新”(국가 중대 전략·중점 분야 정책 용어)의 重는 zhòng — 따옴표로 감싼 两重이거나 两新과 이어질 때만. 两重性·两重天은 chóng 그대로. j는 两의 위치
  const isLiangZhong = (s, j) => (s[j - 1] === '“' && s[j + 2] === '”') || /^[”"]?[、，,]?[“"]?两新/.test(s.slice(j + 2, j + 7).join('')) || /两新[”"]?[、，,]?[“"]?$/.test(s.slice(Math.max(0, j - 5), j).join(''));
  // 导游|说·旅游|说明·优势|力压처럼 띄어쓰기 분할이 두 글자를 갈라놓으면 앞뒤 단어의 글자를 가로챈 것이다.
  // 导游를 읽기 단어로 먼저 잡는 길은 领导游说·引导游说를 깨뜨려 쓰지 않는다. 분할이 없으면 막지 않는다
  const splitApart = (s, i) => { if (!_loadWordSet()) return false; const sp = _segAt(s, i); return sp[0] !== i || sp[1] < i + 2; };
  // 地方의 기본은 장소(dìfang)이고, 중앙과 맞서는 "지방"(dìfāng)은 정한 꼴만 잡는다. 地方经济·地方工作는 장소 뜻과 섞여 넣지 않는다.
  // 앞의 的·个·些는 막지 않는다(党的地方各级·一些地方政府가 모두 "지방")
  const DIFANG1_NEXT = /^(?:政府|人民政府|党委|当局|各级|财政|立法|行政|债|专项债|国企|保护主义|两会|志(?![愿气向])|党政|党组织|分级|层面)/;
  // 找个地方和部门经理聊·这地方特色很多는 장소라 个·지시어 뒤는 뺀다(因此·对此의 此는 지시어가 아니다)
  const DIFANG1_NEXT_NOT_GE = /^(?:和(?:各|有关)?部门|特色|风味(?=菜|小吃|美食|名|食|套餐|点心|餐|特产))/;
  // 정책 문서의 "鼓励地方…": 행정 동사의 목적어는 지방 정부. 这个组织地方不大·符合要求地方才能用은 동사가 아니라 명사라 앞 글자로 뺀다
  const DIFANG1_VERB_BEFORE = /(?:鼓励|引导|支持|指导|督促|督导|推动|强化|评估|帮助|给予|赋予|调动|发挥|加强对|(?:^|[^个该这那的])组织|(?:^|[^的合按])要求)$/;
  // ，地方可结合实际: 절 첫머리에서 지침을 받는 쪽. 那地方可大了는 장소라 뒤를 좁힌다
  const DIFANG1_MAY = /^(?:可|要|应)(?:以)?(?:结合|根据|按照|因地制宜)/;
  const isRegionDifang = (s, i) => {
    const next = s.slice(i + 2, i + 6).join('');
    if (DIFANG1_NEXT.test(next) || (!has('个这那哪', s[i - 1] || '') && !(s[i - 1] === '此' && !has('因对为由据就从', s[i - 2] || '')) && DIFANG1_NEXT_NOT_GE.test(next))) return true;
    // 指导地方便…: 뒤 글자가 方과 한 단어면 어느 쪽도 아니다
    if (DIFANG1_VERB_BEFORE.test(s.slice(Math.max(0, i - 4), i).join('')) && !has('向便式面法案', next.charAt(0) || ' ')) return true;
    if ((i === 0 || clauseEnd(s[i - 1])) && DIFANG1_MAY.test(s.slice(i + 2, i + 10).join(''))) return true;
    const p = s[i - 1] || '';
    if (has('和与到至', p)) return s.slice(Math.max(0, i - 3), i - 1).join('') === '中央';
    // 转向地方向·自由地方便: 뒤 글자가 方과 한 단어가 되는 꼴은 장소도 지방도 아니다
    if (has('由向', p)) return !has('向便式面', next.charAt(0) || ' ') && !has('自理', s[i - 2] || ' ');
    return false;
  };
  // 常住地提供·建设用地指标처럼 "곳·땅"인 명사 접미 地(dì). 뒤에 동사가 오는 꼴이 대부분이라 뒤 글자로는 못 가려 앞말로 잡는다.
  // 부사 地가 붙을 수 있는 말(集中地·密集地·象征地·忍不住地·实用地)은 넣지 않는다
  const DI_NOUN_BEFORE = /(?:常住|户籍|祖籍|原籍|就业|就医|参保|流入|流出|注册|经营|水源|起源|来源|举办|事发|新发|聚居|祖居|侨居|原居|聚集|诞生|旅游|度假|驻扎|管辖|田间|跑马|玉米|丘陵|[蜀农军校央]|(?:^|[^实通适耐受管])用|(?:^|[^象特长])征|(?:^|[^一])台)$/;
  const isNounDi = (s, i) => {
    if (DI_NOUN_BEFORE.test(s.slice(Math.max(0, i - 4), i).join(''))) return true;
    const p = s[i - 1] || '';
    const n = s[i + 1] || '';
    // 앞 글자만으로는 부사와 겹쳐 뒤 글자까지 봐야 하는 꼴: 战地记者·割地赔款·近地轨道·对地攻击·危地马拉·西地那非·地市级
    return (p === '战' && has('记服报', n)) || (p === '割' && has('赔求让', n)) || (p === '近' && has('轨天空', n)) || (p === '对' && s[i - 2] !== '针' && has('攻任打', n)) || (p === '危' && n === '马') || (p === '西' && n === '那') || (n === '市' && s[i + 2] === '级');
  };
  // 은행 行(háng): 招行·开户行·经办行·发卡行·交行(交通银行)은 글자 순서만으로, 我行(우리 은행)은 같은 문장에 은행 말이 있을 때만. 我行我素·我行过는 xíng
  const BANK_CTX = /贷款|信用卡|主页|网点|账户|存款|理财|柜台|银行|客户|开户|利率|按揭|个贷|额度|办理/;
  const _bankHang = (p, n, pp, s, i) => {
    if (has('为动径走驶贿星政使摘', n)) return false; // 招行为·交行政·开户行动 같은 xíng 꼴
    if (p === '招' || (p === '户' && pp === '开') || (p === '办' && pp === '经') || (p === '卡' && pp === '发')) return true;
    if (p === '交') return !has('外社送移', pp || '');
    return p === '我' && n !== '我' && !has('过', n) && BANK_CTX.test(s.slice(Math.max(0, i - 30), i + 30).join(''));
  };
  // 가로채기 단어: 글자 읽기와 다른 글자가 단어 밖 띄어쓰기 단어에 속하면 묶지 않는다(两国关系一直发展의 直发, 其中签订의 中签).
  // 모든 단어에 걸면 变相会·漫漫长路·身为가 새로 틀려, 말뭉치 36만 문장에서 바뀐 결과를 읽고 확인한 단어만 넣는다.
  const GRAB_WORDS = new Set(('受降 间隔 国行 实相 工行 中签 有为 重提 日没 水相 名分 中行 本分 品相 名相 量计 内行 割包 发式 照相 间或 国难 上当 排行 大难 外行 记为 重生 同行 定分 上相 内传 手相 易传 外传 组分 有朝 出差 反相 金发 别处 面相 季相 经传 治丧 车行 选中 本行 才分 校准 外场 散体 本相 好学 身分 染发 行长 长发 少将 调相 不当 少儿 入行 月相 留空 年长 须发 有空 华发 一打 间使 接发 重又 得当 农行 对应 非得 山斗 外相 出处 到处 种粮 朝朝 后传 少东 处分 气相 长命 强使 重创 好战 情分 星相 家当 长石 散工 直发 相称 便难 慢长 号叫 美发 史传 重制 间作 重文 区处 种牙 发带 间接 明处 长波 两重 即为 长岛 月分 调资 人参 供应 朝阳 种养 换行 冠名 银发 中招 划过 下调 校对 守分 变为 哈达 转行 本处 雅相 查重 证供 散居 重联 别传 团长 强辩 结出 重审 量表 公证处 乐感 调教 择不开 上声 散见 细数 工口 制模 停车处 立传 量测 去重 得出 上供 长程 量具 当成 逐行 大为 斗六 转去 命相 露白 格登 重置 爱将 重担 供职 身长 济水 閒空 调协 给事 处所 厦门 大兴 自传 查没 长毛 一切 散座 露相 国都 应分 重排 将令 出没 调控 朝日 成分 洋相 逃奔 黑发 飞转 调制 过分 世相 系上 我操 露风 数清 定当 友尽 转纽 强逼 调节 山难 中彩 长班 布什 要求 抽中 遇难 篇什 行会 看相 小传 少艾 非难 看门 难经 夫妻相 苦难 长三 调整 供认 洋行 在行 系著 加长 调酒 临难 道观 教书 论语 长葛 精当 分行 属相 内省 会长 若干 重合 做为 切中 重查 少男 弹射 糖分 色子 东阿 岁差 识相 果切 调准 质难 色相 长于 海相 船只 汗国 好动 重围 落难 单县 时差 商行 重现 调和 称心 验血 附和').split(' '));
  // 같은 단어도 반대로 읽히는 꼴 — true면 단어를 그대로 묶는다
  const GRAB_KEEP = {
    '上当': (s, i) => s[i + 2] === '了', '得当': (s, i) => s[i + 2] === '了', '国难': (s, i) => s[i + 2] === '当',
    '中签': (s, i) => s[i + 2] === '率', '外行': (s, i) => s[i + 2] === '人', '种粮': (s, i) => !has('各这那', s[i - 1] || ''),
    '相称': (s, i) => s[i - 1] !== '交', '长岛': (s, i) => s[i - 1] !== '州', '供应': (s, i) => s[i - 1] !== '提',
    '有空': (s, i) => has('房位座', s[i + 2] || ''), '会长': (s, i) => s[i - 1] === '会', '重文': (s, i) => s[i - 1] === '多', // 没有空房·协会会长安·多重文明
    // 银行的行长长得高·央行前行长: 분할이 长得·长长·前行으로 갈려 行长이 풀린다. 一行长长的队伍·两行长得一样·向前行长跑·前行长达十年은 줄·가다라 그대로 푼다
    '行长': (s, i) => (s[i + 2] === '长' && has('得大高胖瘦相着啥什', s[i + 3] || '') && !/[一二两三四五六七八九十几这那每排成\d]/.test(s[i - 1] || '')) ||
      (s[i - 1] === '前' && !has('向往朝续难', s[i - 2] || '') && !has('达期途跑路久远征江河线', s[i + 2] || '')),
    '重创': (s, i) => !has('尊注偏看着侧', s[i - 1] || '') && s[i + 2] !== '新',
  };
  // GRAB_WORDS는 글자를 홀로 읽은 값과 견줘서, 홀로 읽어도 똑같이 틀리는 글자(国家|长期의 长은 앞이 家라 zhǎng, 攻击|中国의 中은 앞이 击라 zhòng)와
  // 한 단어 안에 든 말(加拿大人의 大人)을 못 막는다. 아래 단어는 글자가 실제로 속한 단어의 읽기를 돌려준다.
  // 部长江泽民·校长江天文·队长安智煐·行长年会처럼 직함 뒤는 사람 이름·다른 말일 때가 많아, 长으로 시작하는 단어는 말뭉치에서 확인한 것만 받는다
  const BOSS_GRAB = new Set('家长 会长 局长 院长 部长 队长 团长 校长 市长 处长 行长 班长 师长 厂长 所长 船长 组长'.split(' '));
  const LONG_OWNER = new Set('长期 长久 长远 长时间 长度 长征 长途 长颈鹿 长廊'.split(' '));
  // 市长|征询·团长|征战·处长|途经·所长|期满·院长|期刊: 분할이 长征·长途·长期로 잘못 묶지만 뒤 두 글자가 한 단어다. 长期满足·长期货币는 그대로
  const LONG_NOT = /^长(?:期(?:满(?!足)|刊|货(?![币物款]))|征(?:[询战求集收用召调服伐税]|兵(?!团))|途[经中]|度(?:[过假日]|量(?!单))|廊下)/;
  const LONG_IDIOM = /^长(?:治久安|驱直入|篇小说)/; // 띄어쓰기 목록에 없어 国家|长|治|久|安, 部长|篇|小说로 잘못 나뉜다
  // 一拳击中心口(拳击|中心)·被枪击中年的(枪击|中年)처럼 몸을 치는 말은 분할이 틀릴 수 있어 넣지 않는다
  const HIT_FRONT = new Set('攻击 打击 抨击 反击 回击 冲击 袭击 突击 出击 点击 任命 致命 寿命'.split(' '));
  const HIT_NOUN = new Set('袭击 冲击 攻击 打击 任命 寿命'.split(' ')); // 袭击中丧生(~하는 중). 被枪击中·被雷击中·攻击中目标는 맞다
  const REN_AFTER_DA = new Set('波哥大 交大 扩大 巨大 重大'.split(' ')); // 老大人·李大人은 어르신
  const REN_AFTER_FU = new Set('斯拉夫 南斯拉夫 利沃夫'.split(' '));
  // i는 두 글자 단어 w의 첫 자리. w가 가로챈 것이면 { w: 둘째 글자가 속한 단어, p: 그 읽기, g: 밑줄 }
  function _grabOwner(s, i, w, span) {
    const A = span[i];
    const B = span[i + 1];
    if (!A || !B) return null;
    const front = A[1] === i + 1 ? s.slice(A[0], A[1]).join('') : '';
    const own = B[0] === i + 1 ? s.slice(B[0], B[1]).join('') : '';
    if (BOSS_GRAB.has(w)) {
      const idiom = LONG_IDIOM.exec(s.slice(i + 1, i + 5).join(''));
      if (idiom) return { w: idiom[0], p: 'chang2', g: false };
      // 家|长期·院|长期처럼 앞이 한 글자뿐이면 분할을 덜 믿어(进入家长|期) 밑줄을 남긴다
      return front && LONG_OWNER.has(own) && !LONG_NOT.test(s.slice(i + 1, i + 5).join('')) ? { w: own, p: 'chang2', g: front.length === 1 } : null;
    }
    if (w === '击中' || w === '命中') {
      if (own.length >= 2) return HIT_FRONT.has(front) && (_words.get(own) || 'zhong1').startsWith('zhong1') ? { w: own, p: 'zhong1', g: false } : null;
      return own && HIT_NOUN.has(front) && !has('了目球靶', s[i + 2] || '') ? { w: own, p: 'zhong1', g: false } : null;
    }
    if (w === '大人' || w === '夫人') {
      if (A[0] < i && A[1] === i + 2) return s.slice(A[0], A[1]).join('') === '加拿大人' ? { w: '加拿大人', p: 'ren2', g: false } : null;
      return own === '人' && (w === '大人' ? REN_AFTER_DA : REN_AFTER_FU).has(front) ? { w: own, p: 'ren2', g: false } : null;
    }
    return null;
  }
  // 可以为|所欲为·不过分|道扬镳: 뒤 단어가 표에 있어도 왼쪽부터 묶는 탓에 앞 단어가 첫 글자를 먼저 가져간다. 띄어쓰기 분할이 뒤 단어의 첫 글자에서 끊기면 앞 단어를 묶지 않는다.
  // 모든 단어에 걸면 过得去·由不得不가 틀어져, 말뭉치에서 확인한 단어만 둔다. 差不多(误差|不多)·长期以来(生长期|以来)는 반대로 읽히는 꼴이 자연스러워 뺐다
  const TAIL_OWNER = new Set(('为什么 为所欲为 当务之急 得天独厚 分庭抗礼 分道扬镳 分身乏术 举足轻重 传宗接代 乐此不疲 难以置信 不省人事 ' +
    '传感器 处理器 适应性 飞行员 佛教徒 数字信号 应许之地').split(' '));
  // 成员国|都·风能和|地热能·当|成千上万: 말뭉치에서 바뀐 자리를 모두 읽어 틀어진 곳이 없던 단어. 앞 단어가 첫 글자를 가로채지 못하게 하고(_stealsHead),
  // EDGE_NEW는 이 때문에 표에 새로 담은 말이라 띄어쓰기 분할이 양 끝에서 끊길 때만 묶는다. 사전의 세 글자 이상 단어 전체에 걸면 我的天哪·粗心大意·由不得不 등이 틀어진다.
  // 过生日(没得到过|生日)·开玩笑(撇开|玩笑话)·会员卡(卡住)·长方形(队长|方形)·以色列(뒤 为의 밑줄이 틀린 채 사라짐)는 반대로 읽히는 꼴이 있어 넣지 않는다
  const EDGE_NEW = new Set(('一揽子 一棍子打死 一举两得 三头六臂 不能自已 世世代代 中国同盟会 主权国家 主办国 乍得湖 乳制品 亚特兰大 人工智能 伏地挺身 伯利恒 伯明翰 低成本 作曲家 俾路支省 个人储蓄 个人电脑 个性化 个体户 候选人 候风地动仪 傻大个 ' +
    '价值观 先天不足 光明正大 全国人大 公地悲剧 共和国 共和党 出人头地 出埃及记 出发点 分布式 分水岭 分裂主义 切合实际 劫后余生 动辄得咎 化妆品 十二地支 卡地亚 印度教 参谋长 参议院 参选人 口是心非 司马懿 各得其所 ' +
    '吉林省 名正言顺 呱呱坠地 哈米尔卡 唾手可得 国际收支 地动仪 地动山摇 地勤人员 地外文明 地心吸力 地检署 地热能 地热资源 地狭人稠 地老天荒 垃圾食品 基本面 基础设施 塔利班 外国人 多元文化主义 多米尼克 天不怕地不怕 天然气 天生丽质 ' +
    '失而复得 奢侈品 奴隶主 委员长 孟加拉国 安得拉邦 定居点 密西西比 实际上 对冲基金 小儿麻痹症 小混混 工业国 巴洛克 巴尔干 常任理事国 引人入胜 引人注目 弗里得里希 形式化 得而复失 从来不 急诊室 患得患失 意大利 意识到 ' +
    '愤愤不平 成千上万 成员国 成年人 成群结队 战列舰 战死沙场 房地美 手忙脚乱 手无寸铁 打成一片 收复失地 收益率 攻城略地 数以千计 数以百计 数据库 文天祥 新冠肺炎 新闻自由 断断续续 昏天黑地 昭披耶河 时间点 会员国 会议室 ' +
    '有可能 有得有失 本来面目 东正教 东西宽 东西湖区 东道国 机器人 欧里庇得斯 历史学家 死得其所 死心踏地 气溶胶 水利部 江苏省 波多黎各 海湾国家 消费品 测地线 准确性 温哥华 温得和克 火箭弹 为之一振 为的是 无可奈何 ' +
    '无可争议 无可置疑 无意中 无精打采 牛鬼蛇神 狂妄自大 理事长 生机勃勃 生活方式 生产率 生育率 产油国 毕业生 当且仅当 当权派 当权者 畸形儿 发祥地 百分点 相持不下 真面目 社会民主 祖父母 租借地 秦惠文王 笛卡儿 ' +
    '策源地 简明扼要 糖蛋白 纺织品 结核病 绝大多数 线性规划 总参谋长 罗斯福 联合国 肯尼亚 举一反三 举步维艰 花天酒地 莫卧儿王朝 落荒而逃 行之有效 装甲车 西伯利亚 西班牙 亲眼目睹 触手可得 计算器 设得兰群岛 证券交易所 起作用 ' +
    '超级大国 跨性别 载客量 转折点 农产品 造物主 过滤器 过犹不及 适得其所 量化宽松 阿根廷 隆隆声 雅温得 集散地 难上加难 难以忍受 养儿防老 养老金 马拉地语 高质量 麦地那').split(' '));
  const EDGE_WORDS = new Set([...EDGE_NEW, ...('一个个 人际关系 切尔诺贝利 卷土重来 国子监 地下水 奇思妙想 弹道导弹 得不偿失 得不到 心知肚明 有的时候 相当于 看起来 称之为 处方药 行不通 行将就木 行李箱 办事处 长年累月 关系网 音乐会 音乐节').split(' ')]);
  // 人为的|是非·无意|中伤别人·全国人大将|就(将就로 묶임)는 단어로 보지 않는다
  const EDGE_BLOCK = {
    '为的是': (s, i) => has('人以认作成行', s[i - 1] || ''),
    '无意中': (s, i) => s[i + 3] === '伤' && s[i + 4] !== '害',
    '全国人大': (s, i) => s[i + 4] === '将' && s[i + 5] === '就'
  };
  const TAIL_HEAD = new Set([...TAIL_OWNER, ...EDGE_WORDS].map((w) => w[0]));
  // i에서 시작하는 len 글자 단어(읽기 parts)가 TAIL_OWNER·EDGE_WORDS 단어의 첫 글자를 가로채는가. EDGE_WORDS는 끝도 분할 경계여야 한다.
  // 为什么는 以为|什么·变为|什么(wéi)와 겹쳐, 앞말이 두 글자 이상인 온전한 단어(以色列·北约·改变)이고 읽기가 실제로 갈릴 때만 받는다
  function _stealsHead(s, i, len, span, parts) {
    for (let j = i + 1; j < i + len; j++) {
      if (!TAIL_HEAD.has(s[j]) || !span[j] || span[j][0] !== j) continue;
      for (let n = i + len - j + 1; n <= 6; n++) {
        const w = s.slice(j, j + n).join('');
        if (TAIL_OWNER.has(w) && (w !== '为什么' || (span[j - 1][1] - span[j - 1][0] >= 2 && parts[j - i] !== 'wei4'))) return true;
        if (EDGE_WORDS.has(w) && w.length === n && span[j + n - 1] && span[j + n - 1][1] === j + n && !(EDGE_BLOCK[w] && EDGE_BLOCK[w](s, j))) return true;
      }
    }
    return false;
  }
  // 曲子弹了一遍·孩子弹钢琴: 앞말의 子와 동사 弹이 子弹(총알)으로 묶인다. 子弹은 거의 다 총알이라 子로 끝나는 말을 정해 둔 것만, 뒤가 연주·동작일 때 가른다. i는 子 자리
  function _ziThenTan(s, i) {
    const p = s[i - 1] || '';
    return (has('曲孩儿猴妻嫂女男弟', p) || (p === '伙' && s[i - 2] === '小')) && s[i + 1] === '弹' && has('了着过完得琴钢吉古奏起一', s[i + 2] || '');
  }
  // 就得出发·我得出门·明天得出差(~해야 한다): 得出 단어가 가로챈다. 出 뒤 글자를 정해 두고(得出结论은 그대로), 그 글자가 다음 말에 붙는
  // 得出发现·得出去年的数据·得出国家层面的结论·得出差异는 값의 글자로 뺀다
  const DEI_OUT_NOT = { '发': '现展生布表明病言起觉射', '门': '诊道类槛', '去': '年除世掉', '国': '家内人际民有产度王庆', '差': '异距别值额错', '院': '长士子校系线落',
    '钱': '币', '力': '学量矩臂度', '趟': '', '面': '积值', '席': '位次数率' };
  const _deiLeave = (s, i) => s[i + 1] === '出' && has('就还也们天点我你他咱早先又都该家周年月晚儿后次', s[i - 1] || '') && DEI_OUT_NOT[s[i + 2]] !== undefined && !has(DEI_OUT_NOT[s[i + 2]], s[i + 3] || '');
  // 以此为准의 以가 같은 절 앞에 있나. 晋升为准将처럼 직함을 주는 동사가 바로 앞이면 以가 있어도 为 + 准将이다. i는 为 자리
  const _yiWeiZhun = (s, i) => !has('升任封授', s[i - 1] || '') && /以[^，。；：！？,.;:!?]*$/.test(s.slice(Math.max(0, i - 24), i).join(''));
  // X心(开心·担心…) 뒤의 得는 정도보어라 心得(소감)가 아니다
  const XIN_FEEL = '开担放小关细热伤虚专恶烦粗甘寒操费称顺安耐宽舒';
  const _rereads = (s, i) => /^(?:[了过完]|一[遍次]|《|经典|[这那][本部篇封段])/.test(s.slice(i + 2, i + 4).join(''));
  // 实际上将会·理论上将军队: 추상어 + 上 뒤의 将은 "~할 것이다·~을"(jiāng)
  function _abstractShang(s, i) {
    return /(?:实际|事实|理论|原则|根本|基本|本质|实质|总体|整体|客观|形式|意义|程度|国际|历史)$/.test(s.slice(Math.max(0, i - 2), i).join(''));
  }

  // 大校|正师·上校|正准备: 계급과 서술/직책이 맞닿을 때만 校正을 비킨다. 扩大校正·软件中校正은 교정하다.
  // i는 校 자리. 분할 목록도 校正으로 잘못 묶는 경우가 있어 계급 앞뒤 문맥을 함께 본다.
  function _rankThenZheng(s, i) {
    const lead = s[i - 2] || '';
    return has('大上中少', s[i - 1] || '') && s[i] === '校' && s[i + 1] === '正' &&
      (!isHan(lead) || has('这那某该位名个是任的老', lead)) &&
      /^(?:在|要|准备|打算|带领|指挥|向(?:上级|下级|部队|大家|士兵|同事|记者|领导)|师|团|营)/.test(s.slice(i + 2, i + 5).join(''));
  }

  // i는 分. 화학의 "一分子葡萄糖·脱去一分子的水"와 갈리게 앞은 소속 말, 뒤는 절 끝만 받는다
  const _isMemberFen = (s, i) => s[i] === '分' && s[i - 1] === '一' && s[i + 1] === '子' && !isHan(s[i + 2] || '') && /(?:的|社会|家庭|集体|团队|国家|世界|自然|班级)$/.test(s.slice(Math.max(0, i - 3), i - 1).join(''));

  // i는 中. "书中标有…"처럼 책·그림 안에 표시된 것
  const _isMarkedIn = (s, i) => s[i + 1] === '标' && has('有出明注记', s[i + 2] || '') && /(?:书|图|本文|下表|上表|附表|教材|课本)$/.test(s.slice(Math.max(0, i - 2), i).join(''));

  // i는 为. "可以为1970至2069·可以为unsigned·可以为5米·可以为空"의 값(wéi). "可以为1000人提供·为iPhone充电"은 뒤에 말이 이어진다
  const _canBeValue = (s, i) => s[i - 1] === '以' && s[i - 2] === '可' && /^(?:[0-9]+(?:\.[0-9]+)?(?:[至到~〜-][0-9]+(?:\.[0-9]+)?)?(?:[%％]|厘米|毫米|公里|千米|公斤|千克|毫升|分钟|小时|[米个位次年月天日秒倍度克升元])?|[A-Za-z_]+|(?:空|零|正|负|任意|整)[数值]?)(?=[（(，。；,.;]|$)/.test(s.slice(i + 1, i + 24).join(''));

  // 射击中心·拳击中心·放射中心의 中(zhōng). 一拳击中心口·射中心脏은 中(zhòng) + 心口·心脏. i는 中의 위치
  const _centerAfterHit = (s, i) => s[i + 1] === '心' && !has('脏口窝房灵坎头里', s[i + 2] || '')
    && ((s[i - 1] === '击' && has('射拳搏', s[i - 2] || '')) || (s[i - 1] === '射' && has('发注辐放', s[i - 2] || '')));
  // 袭击中，有…·攻击中受伤: 하는 중(zhōng). i는 中의 위치. 射中·被击中은 앞 글자가 달라 그대로
  const _duringHit = (s, i) => s[i - 1] === '击' && has('袭攻打突抨冲射', s[i - 2] || '') && /^(?:$|[，,]|受伤|丧生|遇难|死亡)/.test(s.slice(i + 1, i + 3).join(''));
  const _afterPost = (s, i) => has('担兼现历主就继出调卸连', s[i - 1] || '');
  const _afterSurname = (s, i) => has('刘劉张張陈陳杨楊李王周吴吳黄黃孙孫胡郭何马馬高林徐', s[i - 1] || '');
  // 落下了两节课·把功课落下的 쪽은 "빠뜨리다" là. 잎·해가 落下하는 luò는 뒤에 수업·숙제가 없다
  function _missedLesson(s, i) {
    return /(?:功课|作业|课程)(?:都|也|给)?$/.test(s.slice(Math.max(0, i - 5), i).join('')) || /^落下[了过]?的?(?:好几|[一两二三四五六七八九十几半整些0-9]*)[节门堂次天周]?的?(?:功课|课(?!桌)|作业)/.test(s.slice(i, i + 12).join(''));
  }

  // 数他最高·全班数我第一(손꼽히다) shǔ. 人数他们最多·分数我最高처럼 X数가 명사인 앞말은 받지 않는다
  function _countsAsTop(p, n, pp, s, i) {
    return has('他她它我你谁', n) && (!isHan(p) || has('就要还当算习歌中', p) || (p === '里' && !has('公英', pp)) || (pp === '全' && has('班校村队组厂院县市国', p)))
      && /^.们?[^，。！？,.!?]{0,3}(?:最|第一)/.test(s.slice(i + 1, i + 8).join(''));
  }

  // 水没过车轮(잠기다 mò)과 薪水没过线·下水没过石桥(안 지나갔다 méi)는 글자가 같다. 물이 차오르는 것이 분명한 두 꼴만 mò로 읽고 나머지는 méi에 밑줄.
  // ① 차오르는 물이 주어: 水 앞 글자를 받는 쪽으로 정해 薪水·下水·瓶水·墨水·下雪를 거른다. ② 조리법: 액체를 붓고 재료가 잠기게. i는 没 자리
  const FLOOD_BEFORE = /(?:(?:^|[^一-鿿]|[洪积積海潮河江湖雨污冰溪泉井池清大深热熱温溫凉涼冷的里裏中上面这這那被])(?:水|雪)|洪|泥浆|泥漿|泥水|淤泥|深雪|[荒野杂雜青]草|(?:^|[^一-鿿]|[海巨大风風被])浪)(?:很快|随后|隨後|已经|已經|一下子|几乎|幾乎|快要|要|渐渐|漸漸|慢慢|逐渐|逐漸|直接|瞬间|瞬間|完全|眼看|刚好|剛好|刚刚|剛剛|刚|剛|就|都|也|快|即将|即將)*$/;
  const RECIPE_BEFORE = /(?:(?:加|倒|放|注|添)[^，。；！？,.;!?]{0,6}?(?:水|汤|湯|油|料酒|卤汁|滷汁|酱汁|醬汁)[，,]?(?:以|至|直到|使)?|(?:水|汤|湯)的?量[^，。；！？,.;!?]{0,3}?)(?:能|要|刚好|剛好|刚刚|剛剛|恰好|刚|剛)*$/;
  const NOT_FLOOD_AFTER = /^(?:几(?!乎)|幾(?!乎)|多|久|一?会|一?會|[一两兩二三四五六七八九十半0-9]+(?:天|分|秒|小时|年|月|周|个|個)|[百千万亿萬億]|关|關|去|问|問|来|來|期|滤|濾|户|戶|节|節|热|熱|瘾|癮|境)/;
  const FLOODED_HEAD = /^[^，。；！？,.;!?]{0,6}?[膝踝腰胸脚腳腿头頭顶頂肩脖嘴鼻腹背轮輪胎面桥橋路鞋靴车車屋房阶階苗堤岸板门門窗座盖蓋椅桌床田身肚槛檻带帶墙牆石树樹草]/;
  const FOOD_HEAD = /^[^，。；！？,.;!?]{0,6}?(?:食|材|料|肉|鸡|雞|鸭|鴨|鱼|魚|虾|蝦|排|骨|翅|蹄|米|豆|菜|瓜|果|藕|笋|筍|菇|蛋|面|麵|粉|它|所有|全部)/;
  function _floodAfter(s, i) {
    if (s[i + 1] !== '过' && s[i + 1] !== '過') return null;
    const after = s.slice(i + (s[i + 2] === '了' ? 3 : 2), i + 16).join('');
    return NOT_FLOOD_AFTER.test(after) ? null : after;
  }
  function _floodOver(s, i) {
    const after = _floodAfter(s, i);
    if (after === null) return false;
    const before = s.slice(Math.max(0, i - 16), i).join('');
    if ((RECIPE_BEFORE.test(before) || /以(?:刚好|剛好|刚刚|剛剛)?$/.test(before) && /^[^，。；！？,.;!?]{1,8}?[为為](?:宜|度|准|準|佳)/.test(after))
      && (FOOD_HEAD.test(after) || FLOODED_HEAD.test(after))) return true;
    // 水没过安检门就被扣了: 뒤에 就·便가 이어지면 "지나기 전에"일 수 있다
    if (!FLOOD_BEFORE.test(before) || /^[^，。；！？,.;!?]{1,10}?[就便]/.test(after)) return false;
    return FLOODED_HEAD.test(after) || (!isHan(after.charAt(0)) && before.includes('被'));
  }
  // 물·국물 얘기 뒤의 没过인데 확정 못 한 자리는 밑줄
  const _maybeFlood = (s, i) => _floodAfter(s, i) !== null
    && /[水雪汤湯浆漿浪洪汁油][^。！？!?]{0,14}$/.test(s.slice(Math.max(0, i - 16), i).join(''));

  // 一间朝阳的房间(햇볕이 드는 cháo): 朝阳的房价(차오양구)와 갈리게 방·창·비탈만 받는다. i는 朝 자리
  const _facingSun = (s, i) => s[i + 1] === '阳' && /^的?(?:房间|屋子|卧室|阳台|窗户|窗子|山坡|坡地|一面|一侧)/.test(s.slice(i + 2, i + 6).join(''));
  // 지명 cháoyáng인지 아침 해 zhāoyáng인지 꼴로 못 정하는 자리: 장소를 가리키는 앞뒤 말이 있으면 밑줄
  const _maybeChaoyang = (s, i) => s[i + 1] === '阳' && !/^(?:产业|行业|升起|初升)/.test(s.slice(i + 2, i + 4).join(''))
    && (/(?:到|去|在(?!朝)|从|往|回|抵|赴|住|市|省|京)$/.test(s.slice(Math.max(0, i - 1), i).join('')) || /^(?:县|站|那|这边|的)/.test(s.slice(i + 2, i + 4).join('')));

  // 炉子里一直烧着火(불을 때고 있다 zhe). 烧着火了(불이 붙었다 zháo)와는 뒤의 了·앞의 지속 말로 갈린다. i는 着火의 着 자리
  const _keepsFire = (s, i) => s[i - 1] === '烧' && s[i + 2] !== '了'
    && /(?:一直|还|正|正在|[炉灶膛炕锅盆][^，。；！？,.;!?]{0,4})烧$/.test(s.slice(Math.max(0, i - 7), i).join(''));

  // 看着很精神(생기 있다 jīngshen): 겉모습을 말하는 동사가 앞에 있어야 확정한다. 很精神만으로는 읽기를 두고 밑줄. i는 神 자리
  const _looksLively = (s, i) => s[i - 1] === '精' && (!isHan(s[i + 1] || '') || has('的吧啊呢了', s[i + 1]))
    && /(?:很|挺|真|特别|格外|多么)精$/.test(s.slice(Math.max(0, i - 3), i).join(''));
  const _looksLivelySure = (s, i) => _looksLively(s, i) && /(?:看着|看起来|看上去|显得|长得|打扮得)[^，。；！？,.;!?]{0,3}精$/.test(s.slice(Math.max(0, i - 8), i).join(''));

  // 大量血迹·能量一样·流量体验: 앞말 끝의 量은 뒤가 血·体·一이어도 liàng
  const _liangNoun = (s, i) => {
    const p = s[i - 1] || '', a = s.slice(i + 1, i + 4).join('');
    if (has('大少质数流含储重存限巨海', p) && !/^量(?!子)/.test(a)) return true;
    if (!isHan(p) || (has('我你您他她它们', p) && !/^体[现验系]/.test(a))) return false;
    return /^(?:一[样直般定旦]|过程|体[现验系制液育型]|血[迹液管本腥]|量子)/.test(a) || (p === '能' && /^(?:一点|体(?![温重])|了[。！？，])/.test(a));
  };
  // 재는 대상이 치수(腰围·裤长·房间的长度)이거나 재는 도구가 바로 앞일 때(用尺子量). 量得准·量好·장소 뒤는 流量不准·把用水量好的처럼 명사와 갈리지 않아 뺐다
  const LIANG_DIM = '(?:[长宽高深厚]度|长短|高[矮低]|身[高长]|体[温重积]|血[压氧糖脂]|[额腋肛]温|心率|脉搏|水[位温]|[腰胸臀头臂腿颈领腕三]围|[肩腰胸]宽|[裤袖裙衣脚腿臂肩]长|周长|面积|直径|半径|[间瞳]?距离?|角度|尺[寸码]|鞋码|海拔|大小|个[子头])';
  const LIANG_VALUE = new RegExp('^(?:[一两三几][下次遍回]|[过完好出准]?了?)(?:(?:[^，。；！？、的 ]{1,6}的)?' + LIANG_DIM + '|[^，。；！？、的 ]{1,4}' + LIANG_DIM + ')');
  const LIANG_BODY = /^(?:下|好几遍|[一两三几][次遍回下])?(?:体温|额温|腋温|血压|血氧|血糖|心率|脉搏)/;
  const LIANG_WHO = /(?:正在|(?:^|[^现存所内潜实外])在|[会要想来去先再又也都就我你您他她]|开始|准备|打算|需要|应该|必须|可以|最好|重新|亲自|仔细|每天|昨天|今天|怎么|(?:给|帮|替|让|请|为)[^，。；！？、的 ]{0,3}[人子娃孩妈爸爷奶婆员友师客]|[他她你我咱]们|医生|护士|师傅|工人|裁缝|妈妈|爸爸|人员)$/;
  const LIANG_WHO_NOT = /(?:机会|社会|主要|重要|必要|其他|将来|本来|未来|理想|首先|优先|成就)$/;
  const LIANG_TOOL = /(?:[直卷皮软钢]尺|尺子|温度计|(?:用|拿)[^，。；！？ ]{0,5}(?:尺|绳子|手指|脚步)|用手)(?:来|去)?$/;
  const _liangMeasure = (s, i) => {
    const b = s.slice(Math.max(0, i - 9), i).join(''), a = s.slice(i + 1, i + 17).join('');
    if (/^天尺/.test(a) || (/^尺(?![寸度])/.test(a) && !/能$/.test(b)) || /风物长宜放眼$/.test(b) || (/^己[，；。]/.test(a) && /人[也先]$/.test(b))) return true;
    return LIANG_BODY.test(a) || LIANG_TOOL.test(b) || (LIANG_WHO.test(b) && !LIANG_WHO_NOT.test(b) && LIANG_VALUE.test(a));
  };
  const WORD_BLOCK = {
    '坐标系': (s, i) => s[i + 3] === '统', '座标系': (s, i) => s[i + 3] === '统', '萨满教': (s, i) => s[i + 3] === '徒', // 坐标|系统·萨满|教徒
    '支持率': (s, i) => s[i + 3] === '先' && !has('升降涨跌', s[i + 4] || ''), '突然间': (s, i) => s[i + 3] === '隔', // 支持|率先实施·突然|间隔
    // 这场|地震: 양사 场이 地震 앞에 온 것
    '场地': (s, i) => s[i + 2] === '震' && /[一二两三四五六七八九十几这那此该首每次\d]/.test(s[i - 1] || ''),
    // ── pinyin-pro 비교: 兴
    // 协助兴建: 앞말 끝 글자와 兴建·兴办이 붙은 것
    '败兴': (s, i) => has('建办修', s[i + 2] || ''),
    // 协助兴建: 앞말 끝 글자와 兴建·兴办이 붙은 것
    '尽兴': (s, i) => has('建办修', s[i + 2] || ''),
    // 协助兴建: 앞말 끝 글자와 兴建·兴办이 붙은 것
    '扫兴': (s, i) => has('建办修', s[i + 2] || ''),
    // 协助兴建: 앞말 끝 글자와 兴建·兴办이 붙은 것
    '助兴': (s, i) => has('建办修', s[i + 2] || ''),
    // 立即兴建·随即兴起: 即兴(즉흥)가 兴建의 兴을 가져간다
    '即兴': (s, i) => has('立随旋', s[i - 1] || '') || has('建办修', s[i + 2] || ''),
    // 莫大兴趣: 大 + 兴趣. 大兴(지명·크게 일으키다)가 아니다
    '大兴': (s, i) => s[i + 2] === '趣',
    // ── pinyin-pro 비교: 卷
    // 卷起来: 起来가 한 말이어야 来가 경성
    '卷起': (s, i) => s[i + 2] === '来',
    // ── pinyin-pro 비교: 为
    // 结果为何尚不清楚는 wéi
    '为何': (s, i) => _weiWhat(s, i),
    // ── pinyin-pro 비교: 长
    // 身体长得很快: 자라다
    '体长': (s, i) => s[i + 2] === '得',
    // 影队长期跟拍·球队长期计划
    '队长': (s, i) => s[i + 2] === '期' && has('影球', s[i - 1] || '') && s[i + 3] !== '望',
    // 产生长期·发生长期: 生长이 长期의 长을 가져간다
    '生长': (s, i) => has('产发衍', s[i - 1] || '') && has('期久', s[i + 2] || ''),
    // ── pinyin-pro 비교: 应
    // 应考虑·应考量: 应 + 考虑
    '应考': (s, i) => has('虑量察', s[i + 2] || ''),
    // ── pinyin-pro 비교: 相
    // 迎面|相撞·以上|相结合: 뒤가 "서로" 동사면 앞말과 묶지 않는다
    '雅相': (s, i) => /^(?:撞|去(?!世)|统一|依|得益|善|隔|结合|较)/.test(s.slice(i + 2, i + 5).join('')),
    // 迎面|相撞·以上|相结合: 뒤가 "서로" 동사면 앞말과 묶지 않는다
    '气相': (s, i) => /^(?:撞|去(?!世)|统一|依|得益|善|隔|结合|较)/.test(s.slice(i + 2, i + 5).join('')),
    // 迎面|相撞·以上|相结合: 뒤가 "서로" 동사면 앞말과 묶지 않는다
    '水相': (s, i) => /^(?:撞|去(?!世)|统一|依|得益|善|隔|结合|较)/.test(s.slice(i + 2, i + 5).join('')),
    // 迎面|相撞·以上|相结合: 뒤가 "서로" 동사면 앞말과 묶지 않는다
    '上相': (s, i) => /^(?:撞|去(?!世)|统一|依|得益|善|隔|结合|较)/.test(s.slice(i + 2, i + 5).join('')),
    // 迎面|相撞·以上|相结合: 뒤가 "서로" 동사면 앞말과 묶지 않는다
    '录相': (s, i) => /^(?:撞|去(?!世)|统一|依|得益|善|隔|结合|较)/.test(s.slice(i + 2, i + 5).join('')),
    // 迎面|相撞·以上|相结合: 뒤가 "서로" 동사면 앞말과 묶지 않는다
    '面相': (s, i) => /^(?:撞|去(?!世)|统一|依|得益|善|隔|结合|较)/.test(s.slice(i + 2, i + 5).join('')),
    // ── pinyin-pro 비교: 重
    // 重装步兵·重装干员·注重装饰: 다시 설치(chóng)가 아니다
    '重装': (s, i) => has('星注甲型', s[i - 1] || '') || /^(?:干员|步|集团|职业|部队|骑兵)/.test(s.slice(i + 2, i + 5).join('')),
    // ── pinyin-pro 비교: 教
    // 家教课程·宗教课: 앞 글자와 한 말
    // 教会孩子坚强: 교회가 아니라 가르쳐 알게 하다
    '教会': (s, i) => _isJiaoTeach(s, i),
    '教课': (s, i) => has('家宗', s[i - 1] || ''),
    // ── pinyin-pro 비교: 得
    // 基准得到
    '准得': (s, i) => s[i + 2] === '到' && s[i - 1] === '基',
    // 迷人得要发疯
    '得要': (s, i) => /^(?:发疯|命|死)/.test(s.slice(i + 2, i + 4).join('')),
    // 惊讶得看着
    '得看': (s, i) => s[i - 1] === '讶',
    // 所得可以
    '得可以': (s, i) => s[i - 1] === '所',
    // 总得分3000分
    '总得': (s, i) => s[i + 2] === '分' && !has('个开', s[i + 3] || ''),
    // ── pinyin-pro 비교: 当
    // 英雄当成为新时代的风尚: 当 + 成为
    '当成': (s, i) => s[i + 2] === '为' && !/[把被将]/.test(s.slice(Math.max(0, i - 10), i).join('')),
    // ── pinyin-pro 비교: 그 밖
    // 娱乐音乐
    '乐音': (s, i) => s[i - 1] === '娱',
    // 在北京都能: 北京 + 都
    '京都': (s, i) => s[i - 1] === '北' && !has('城市', s[i + 2] || ''),
    '朝阳': (s, i) => _facingSun(s, i),
    // 抽调压缩·强调压力: 앞 글자와 한 단어인 调(diào)라 调压이 아니다
    '调压': (s, i) => has('抽强征外借协声语格', s[i - 1] || ''),
    // 一股牛劲直往前冲: 劲 + 直(곧장)이라 劲直(jìng, 굳세고 곧다)이 아니다
    // 干劲直线·酒劲直冲: 앞말이 劲으로 끝나면 劲 + 直. 树干劲直·枝干劲直은 줄기(干)가 곧고 센 것
    '劲直': (s, i) => has('冲往奔窜蹿逼', s[i + 2] || '') || (has('干酒牛股麻闯冲韧狠猛拼钻傻蛮后使起费没加把', s[i - 1] || '') && !(s[i - 1] === '干' && has('树枝躯主茎', s[i - 2] || ''))),
    // 烧着火焰(타고 있다)은 着火가 아니라 烧着 + 火焰
    '着火': (s, i) => s[i - 1] === '烧' && (s[i + 2] === '焰' || _keepsFire(s, i)),
    // 无目的地 + 海上游·邮轮은 상품 이름이라 地가 目的地의 것(목적 없이 dì가 아닌 de)
    '无目的地': (s, i) => /^(?:海上游|邮轮|游轮|航班|航线)/.test(s.slice(i + 4, i + 7).join('')),
    // 猫只·牛只(집합 명사)이 부사 只를 가로챈다(我家的猫只吃鱼·牛只有一个乳房). 명사 쪽은 牛只食用·猫只数量처럼 뒤가 다르다
    '猫只': (s, i) => has('吃喝睡会能要爱喜是有想在认肯好怕抓叫', s[i + 2] || ''),
    '牛只': (s, i) => has('吃喝睡会能要爱喜是有想在认肯好怕叫', s[i + 2] || ''),
    // 船只은 명사가 훨씬 흔해(过往船只·船只不得) 배 한 척을 가리키는 앞말이 있거나 정원을 말할 때만 푼다
    '船只': (s, i) => {
      const n = s[i + 2] || '';
      if (n === '能' && has('坐载装容', s[i + 3] || '')) return true;
      const before = s.slice(Math.max(0, i - 2), i).join('');
      return /(?:[这那]|[这那一][条艘]|小)$/.test(before) && before !== '大小' && has('能可会够有', n) && !(n === '能' && has('否够', s[i + 3] || ''));
    },
    '落下': (s, i) => _missedLesson(s, i),
    // 小心别扎着手·差点砸着手: 앞 동사의 결과보어 着 + 手
    '着手': (s, i) => has('扎砸踩轧撞碰划摔磕烫', s[i - 1] || '') || has('臂腕', s[i + 2] || '') || (s[i + 2] === '指' && has('头尖', s[i + 3] || '')), // 勾着手臂: 手臂의 手
    '称愿': (s, i) => has('意望与', s[i + 2] || '') || s[i - 1] === '应', // 回应称愿意: 称愿(chèn yuàn)이 가로챈다
    '中举': (s, i) => isHan(s[i - 1] || '') && has('行办', s[i + 2] || ''), // 活动中举行: 中 + 举行
    // 射击中心·袭击中，. 击中心脏·击中心灵은 맞히다
    '击中': (s, i) => _centerAfterHit(s, i + 1) || _duringHit(s, i + 1),
    '射中': (s, i) => _centerAfterHit(s, i + 1),
    '旋风': (s, i) => s[i - 1] === '气' && has('暴速眼场力圈', s[i + 2] || ''), // 气旋|风暴·气旋|风速
    '更动': (s, i) => has('荡听情', s[i + 2] || '') || (s[i + 2] === '人' && !has('选员事数手力名', s[i + 3] || '')), // 更动荡·更动人. 更动人选·更动人员은 바꾸다
    '时间差': (s, i) => (s[i + 3] === '不' && s[i + 4] === '多') || s[i + 3] === '点', // 时间差不多
    '咱家': () => true, // 옛 소설의 zá jiā(환관 자칭) — 현대문은 zán jiā
    '金匮': (s, i) => s[i + 2] === '乏',
    '挣得': (s, i) => s[i + 2] === '多' && clauseEnd(s[i + 3] || ''), // 挣得多와 挣得多少钱 구분
    '难得': (s, i) => s[i + 2] === '多' && (!isHan(s[i + 3] || '') || s[i + 3] === '了'), // 要难得多(훨씬 어렵다). 难得多睡一会儿는 nándé
    // 一直发短信·一直发笑脸: 头发 뜻의 直发가 부사 一直를 가로챈다
    '直发': (s, i) => s[i - 1] === '一',
    '地上': (s, i) => s[i - 1] === s[i - 2] && s[i + 2] === '下', // 轻轻地上下晃动: 부사 地 + 上下
    '重读': _rereads,
    '清劲': (s, i) => has('头儿', s[i + 2] || ''), // 看清劲头: 清 + 劲头(jìn)
    '得亏': (s, i) => s[i - 1] === '录', // 录得亏损: 得亏(děikuī 다행히)가 가로챈다
    // 公安分局·西安分公司: 安分(본분을 지키다)이 지명·기관 끝의 安과 分(fēn)을 가로챈다
    '安分': (s, i) => s[i - 1] === '公' || /^(?:局|署|公司|支|校|县|析|行(?![事为為动動]))/.test(s.slice(i + 2, i + 4).join('')),
    // 担心|得·开心|得很: 心得(소감) 단어가 心을 가져가 得까지 경성이 된다. 开心得体会처럼 体会가 붙으면 명사
    '心得': (s, i) => has(XIN_FEEL, s[i - 1] || '') && !(s[i + 2] === '体' && s[i + 3] === '会'),
    '为准': (s, i) => (s[i + 2] === '将' && !_yiWeiZhun(s, i)) || s[i + 2] === '备' || (has('时确', s[i + 2] || '') && !_yiWeiZhun(s, i)), // 提升为准将(zhǔnjiàng) · 为准备考试·为准时到达(为 + 准备·准时)
    // 用手把球·顺手把它(bǎ): 手把(손잡이 bà)가 가로챈다
    '手把': (s, i) => has('顺失用随伸动助反一新选对', s[i - 1] || ''),
    // 标准将·批准将·不准将: X准 + 将(jiāng). 以此为准将来再说: 为准 + 将来(晋升为准将来华访问은 직함)
    // 为首个入驻企业提供服务(wèi + 首个): 为首(우두머리) 단어가 首를 가로챈다. 确定为首个试点·入选为首批는 "~이 되다"라 그대로
    '为首': (s, i) => has('个批家座', s[i + 2] || '') && !has('定选评列成称作认誉聘', s[i - 1] || '') && /^[^，。；！？,.;!?]{1,30}(?:提供|服务)/.test(s.slice(i + 3, i + 36).join('')),
    // 嫦娥一号成功奔月·奔月火箭은 bēn. 奔月底·奔月薪·奔月球(~을 향해)는 bèn 단어 그대로
    '奔月': (s, i) => !has('底初末薪台球入收票份度均中', s[i + 2] || ''),
    '以为': (s, i) => /^(?:国争光|國爭光)/.test(s.slice(i + 2, i + 5).join('')), // 以为国争光为荣: 以 + 为国争光
    '准将': (s, i) => has('标水基批核获瞄对精不恩允照', s[i - 1] || '') || (s[i - 1] === '为' && s[i + 2] === '来' && _yiWeiZhun(s, i - 1)),
    '年长': (s, i) => (s[i + 2] === '期' && s[i + 3] !== '望') || s[i - 1] === '光' || (/比(?:往|去|前|上|常|同|历)$/.test(s.slice(Math.max(0, i - 2), i).join('')) && /^(?:很多|许多|不少|一些|一点|得多|得很|多了|一截)/.test(s.slice(i + 2, i + 4).join(''))), // 比往年长很多: 往年 + 长 // 五亿光年长
    '薄面': (s, i) => has('皮饼团', s[i + 2] || ''), // 薄面皮(báo)
    // 那时长发及腰·回到家时长发已湿透: 时长(길이)이 长发를 가로챘다. 뒤가 发生·发布·发送 같은 말이면 길이다
    '时长': (s, i) => s[i + 2] === '发' && !has('生布行展现挥放送表起动出声言病热光力觉达育射电炎作给明起票货信消', s[i + 3] || ''),
    '得有人': (s, i) => has('听聽闻聞', s[i - 1] || ''), // 听得有人来开门: 听得(들으니) + 有人
    // 处理不得当，·不得当会引起麻烦: 不 + 得当. 不得当老师·当会计(~이 되어선 안 된다)처럼 뒤에 직함이 오면 그대로
    '不得': (s, i) => s[i + 2] === '当' && (!isHan(s[i + 3] || '') || /^(?:会(?!计|长|员)|就|都|也|则|而|且|或|的|引起|引发|造成|导致|容易|很容易|可能)/.test(s.slice(i + 3, i + 6).join(''))),
    '为生': (s, i) => /^(?:计|活|意|物|存|命|态|长|产)/.test(s[i + 2] || ''), // 为生计·生活·生意发愁: 为(wèi) + 명사. 以此为生은 뒤가 없다
    '切向': (s, i) => has('热亲急迫恳关深密', s[i - 1] || ''), // 热切向往
    '子弹': (s, i) => _ziThenTan(s, i),
    // 把面和好了(반죽하다 huó): 和好(héhǎo 화해하다)가 가로챈다. 见面和好·当面和好는 화해라 把·将 뒤나 절 첫머리의 面·粉만
    '和好': (s, i) => _isHuoHao(s, i),
    // 招领处在哪里·接待处在一楼: 处在(chǔzài)가 창구 이름의 处(chù)를 가로챈다
    '处在': (s, i) => _isDeskChu(s, i),
    // 哪里弄来·这里弄好了(里弄 lòng 골목) · 说客家话(说客 shuìkè) · 声称钱(称钱 chèn) · 重要约会(要约 yāo) · 两点半打了电话(半打 dá)
    '里弄': (s, i) => has('哪这那', s[i - 1] || ''),
    '说客': (s, i) => /^(?:家话|家的话|气话|套|人|户|观|厅|房|车)/.test(s.slice(i + 2, i + 5).join('')), // 说客气话·说客人·说客户: 说 + 客X
    '称钱': (s, i) => s[i - 1] === '声',
    // 我要约他吃饭(yào yuē)도 要约가 아니다. 要约人은 거의 법률 용어(청약자)라 人은 뒤에 만남 동사가 올 때만
    '要约': (s, i) => s[i - 1] === '重' || _isYaoYue(s, i),
    '半打': (s, i) => s[i - 1] === '点',
    // 当天气变冷时(dāng)만. 当天气温·当天气象部门(그날 dàngtiān)은 그대로
    '当天': (s, i) => /^气(?:变|好|很|太|不|转|晴|热|冷|寒|炎|恶|暖)/.test(s.slice(i + 2, i + 4).join('')),
    // 你没有为我想过: 有为(yǒuwéi)가 "~를 위해"의 为(wèi)를 가로챈다
    // 他有为人民服务的精神도 같다. 年轻有为·有为青年(wéi)은 뒤에 받는 대상이 없어 그대로
    '有为': (s, i) => s[i - 1] === '没' || _youWeiFor(s, i + 2),
    '打中': (s, i) => s[i + 2] === '心', // 攻打中心城市: 攻打 + 中心
    '挑起': (s, i) => /挑子/.test(s.slice(i + 2, i + 9).join('')), // 挑起了伙夫挑子(메다 tiāo)는 挑起(tiǎo)로 묶지 않는다
    '还给': (s, i) => _isHaiGei(s, i),
    // 부사 还가 앞뒤 글자와 묶여 huán이 되던 자리: 往往还会·开放还不到·探讨还在·还愿意·还席卷了·还报道·还报了名
    '往还': (s, i) => s[i - 1] === '往',
    '放还': (s, i) => s[i - 1] === '开',
    '讨还': (s, i) => has('探商研检', s[i - 1] || ''),
    '还愿': (s, i) => s[i + 2] === '意' && s[i + 3] !== '味',
    '还席': (s, i) => has('卷地', s[i + 2] || ''),
    '还报': (s, i) => has('导道告以', s[i + 2] || '') || (s[i + 2] === '了' && has('名警0123456789一二两三四五六七八九十几', s[i + 3] || '')),
    // 发卡机构·发卡行(카드 발급)가 发卡(머리핀 fàqiǎ)으로 묶이고, 根本没收到包裹의 没收(몰수)·观看中国의 看中(마음에 들다)·治安管理处罚法의 管理处, 还没收拾好의 没收도 뒤 글자를 보면 단어가 아니다
    '发卡': (s, i) => has('机银行商公方人组量数', s[i + 2] || '') || has('心行司构', s[i - 1] || ''), // 发卡量·发卡数量·信用卡中心发卡: 머리핀은 뒤에 이런 말이 안 온다
    // 视频数据·音频数据의 频数(도수)가 视频|数据를 가로채 数가 shuò로 읽힌다. 视频数量도 频 + 数量
    '频数': (s, i) => s[i + 2] === '据' || s[i + 2] === '量' || has('视音', s[i - 1] || ''),
    '没收': (s, i) => s[i + 2] === '到' || s[i + 2] === '拾' && s[i + 3] !== '荒' || s[i + 2] === '过' && s[i + 3] === '了',
    '看中': (s, i) => has('国央心午文医', s[i + 2] || ''), // 看中国·看中医
    '老将': (s, i) => s[i + 2] === '军' && !has('团事衔区医', s[i + 3] || ''), // 老将军: 老 + 将军
    // 通讯处于停产: 通讯处(연락처)가 处于를 가로챈다.
    '通讯处': (s, i) => s[i + 3] === '于' && !/^(?:是|[上下](?:周|月|午|个)|今|昨|明|去年|近日|[0-9０-９一二三四五六七八九十])/.test(s.slice(i + 4, i + 6).join('')), // 通讯处于上周搬迁(연락처)·通讯处于是은 그대로
    '名将': (s, i) => WORD_BLOCK['老将'](s, i), '猛将': (s, i) => WORD_BLOCK['老将'](s, i), // 四名将军·猛将军
    '重演': (s, i) => has('注尊慎郑侧偏', s[i - 1] || ''), '重建': (s, i) => has('注尊慎郑侧偏', s[i - 1] || ''), '重做': (s, i) => has('注尊慎郑侧偏', s[i - 1] || ''), // 注重演员·注重建设
    '中计': (s, i) => has('划算量', s[i + 2] || ''), '中风': (s, i) => s[i + 2] === '险', // 其中计划·阶段中风险
    '命中': (s, i) => has('革使', s[i - 1] || '') && !has('即纵假迫致', s[i - 2] || ''), // 革命中·使命中: 方位의 中. 即使命中은 命中 그대로
    '管理处': (s, i) => s[i + 3] === '罚',
    // 庆应大学(Keiō) 단어가 国庆应该·校庆应邀·喜庆应对·庆应该 같은 庆 + 应该를 가로채지 않게 한다
    '庆应': (s, i) => has('国校节喜大', s[i - 1] || '') || has('该當当对邀', s[i + 2] || ''),
    '慶應': (s, i) => has('國校節喜大', s[i - 1] || '') || has('該當当對邀', s[i + 2] || ''),
    // 不过当时·只不过当我·写过当地·想过当个护士: 과 + 当은 过当(지나치다)이 아니다. 앞이 不想写看听试读说做이거나 뒤가 当时·当地·当局·当我 꼴이면 묶지 않는다
    '过当': (s, i) => has('不想写看听试读说做曾', s[i - 1] || '') || has('时前地年初局中然天我他你她它们今日晚下场务事间面家选个', s[i + 2] || ''),
    '過當': (s, i) => has('不想写寫看听聽试試读讀说說做曾', s[i - 1] || '') || has('时時前地年初局中然天我他你她它們们今日晚下场場务務事间間面家选選個个', s[i + 2] || ''),
    // 配送还可以·发送还是의 送还은 앞 낱말(配送·发送)이 가져가야 한다 — 묶이면 还가 huán이 된다
    '送还': (s, i) => has('配发赠运传输派', s[i - 1] || ''),
    '送還': (s, i) => has('配發赠贈运運传傳输輸派', s[i - 1] || ''),
    // 邹家华为这一工程剪彩: 사람 이름 끝 华 + 为(wèi)를 회사 华为가 가져가지 않게. 支持华为这一决定과 글자가 같아 "절 첫머리 + 성 + 이름 한 글자"로만 좁힌다.
    // 和·向·高·周·方·金·曾처럼 보통 낱말로도 절을 여는 성씨는 뺀다
    '华为': (s, i) => !isHan(s[i - 3] || '') && has('王李张刘陈杨赵黄吴徐孙胡朱郭郑梁谢宋唐韩冯邓曹彭潘袁蒋邹邱贾丁魏薛叶阎余杜戴夏钟汪田姜范傅沈卢崔廖姚', s[i - 2] || '') && isHan(s[i - 1] || '') && /^(?:这|大家|群众|人民|他|她|我)/.test(s.slice(i + 2, i + 4).join('')),
    // 省分行·省分公司·省分会(성 지점·지사 fēn)가 省分(=省份 fèn)으로 묶이지 않게. 各省分行动·省分行政처럼 行이 뒤 낱말의 첫 글자면 그대로 둔다
    '省分': (s, i) => has('公会會局', s[i + 2] || '') || (s[i + 2] === '行' && !has('动動政使走驶駛', s[i + 3] || '')),
    // 지명 会稽·华阴·大栅栏이 보통 말을 가져가지 않게: 会稽查(감사할 것이다)·中华阴历·一个大栅栏(큰 울타리)
    '会稽': (s, i) => has('查核', s[i + 2] || ''),
    '华阴': (s, i) => s[i - 1] === '中',
    '大栅栏': (s, i) => has('个道排扇座', s[i - 1] || ''),
    // 总行动·总行程·总行政의 行은 xíng이라 본점 总行으로 묶지 않는다
    '总行': (s, i) => has('动程政李为驶走', s[i + 2] || ''),
    // 中意关系·中意两国의 中意는 중국·이탈리아
    '中意': (s, i) => /^(?:关系|两国|经贸|双边|友好)/.test(s.slice(i + 2, i + 4).join('')),
    // 第二重型机械: 二重(èrchóng)이 重型(zhòngxíng)의 重을 가져가지 않게
    '二重': (s, i) => s[i + 2] === '型' || s[i - 1] === '第' || has('期周拜', s[i - 1] || '') || (has('期周拜', s[i - 2] || '') && has('一二三四五六日天', s[i - 1] || '')), // 第二重要·第二重灾区: 第二 + 重X. 星期二重创·周四二重挫: 요일 뒤. 二重感染·二重溪(chóng)는 그대로
    // 말뭉치에서 실제로 틀리던 가로채기만 둔다: 玩乐都是·关山难越·避免长青春痘·为难民·散发着迷人·神经传感器. 得以는 아래 得 규칙(多得以至于)과 짝
    '乐都': (s, i) => !(has('海省', s[i - 1] || '') || has('区县', s[i + 2] || '')),
    '山难': (s, i) => s[i - 1] === '关',
    '长青': (s, i) => s[i + 2] === '春',
    '为难': (s, i) => s[i + 2] === '民',
    '着迷': (s, i) => s[i + 2] === '人',
    '经传': (s, i) => s[i - 1] === '神',
    '得以': (s, i) => s[i + 2] === '至',
    '拉长': (s, i) => s[i - 1] === '加', // 孟加拉长大. 拉长时间(lā cháng)은 그대로
    '为重': (s, i) => has('新启建振投组整置办演审订修塑温燃现迁复返', s[i + 2] || ''), // 只为重新开始·为重建家园(wèi + 重X). 以大局为重·为重点·为重要는 wéi 그대로
    '得着': (s, i) => (s[i + 2] === '手' && !has('机套表势指脚枪榴链镯', s[i + 3] || '')) || has('取获博赢', s[i - 1] || ''), // 我们得着手准备了(děi + 着手)·取得着巨大成就(取得 + 着). 得着手机·没得着(dé zháo)는 그대로
    // 可以为我所用은 可以 + 为…所(wéi)
    '可以为': (s, i) => (has('我他你她其', s[i + 3] || '') && s[i + 4] === '所') || _canBeValue(s, i + 2),
    '游说': splitApart,
    '游说团': splitApart,
    '游说团体': splitApart,
    '游说集团': splitApart,
    '势力': splitApart,
    '两重': (s, i) => isLiangZhong(s, i),
    '有着': (s, i) => s[i + 2] === '落' && has('没无', s[i - 1] || ''), // 没有着落의 有着가 着落(zhuó luò)을 가로챈다
    '地步': (s, i) => s[i + 2] === '入' && isHan(s[i - 1] || ''), // 昂扬地步入·高兴地步入会场: 부사 地 + 步入(걸어 들어가다). 到了这个地步는 뒤가 入가 아니라 그대로
    '得手': (s, i) => has('都也直发在脚心冰麻酸疼抖舞足', s[i + 2] || ''), // 紧张得手都在发抖·激动得手直抖: 보어 得 + 手. 得手了·屡屡得手는 그대로
    '地点': (s, i) => (i > 1 && s[i - 1] === s[i - 2] && isHan(s[i - 1])) || _diAdvVerb(s, i), // 重重地点了点头·轻轻地点头: AA + 地(부사 de) + 点(동사). 地点(장소)이 地를 가로채 dì가 된다
    '地理': _diAdvVerb,
    '地道': _diAdvVerb,
    '地图': _diAdvVerb,
    '地形': _diAdvVerb,
    '策应': (s, i) => has('政决对国方良上下', s[i - 1] || ''), // 宏观政策应根据: 政策 + 应(策应 cè yìng이 가로채 yìng이 됨). 相互策应·遥相策应는 앞이 이 글자들이 아니라 그대로
    '作为': (s, i) => isHeZuoWei4(s, i),
    '间接': (s, i) => has('时空期', s[i - 1] || '') && !(s[i - 1] === '时' && s[i - 2] === '同'), // 长时间接触·空间接着: 时间 + 接… 단 同时间接促进(同时 + 间接)는 단어로 묶는다
    '名分': (s, i) => s[i - 1] === '排', // 世界排名分配到四个档次: 排名 + 分配
    // 忠贞观念·忠贞观点: 忠贞 + 观. 号召还没有·应召还要: 召 뒤 还는 부사 hái
    '贞观': (s, i) => has('念点察', s[i + 2] || ''),
    '召还': (s, i) => has('号应', s[i - 1] || ''),
    '人为': (s, i) => has('器工客主友他', s[i - 1] || '') && !has('因素的破坏干扰操', s[i + 2] || ''), // 机器人为记者制作咖啡: 机器人 + 为
    '应当': (s, i) => s[i + 2] === '事' && has('人方者', s[i + 3] || ''), // 应当事人请求(당사자의 요청에 따라): 应 + 当事人
    '了当': (s, i) => has('然时前天地年初场中个', s[i + 2] || ''),
    '典当': (s, i) => has('然时前天地年初场中个', s[i + 2] || ''),
    '家当': (s, i) => has('然时前天地年初场中个', s[i + 2] || ''),
    '定当': (s, i) => has('然时前天地年初场中个', s[i + 2] || ''),
    '有待': (s, i) => s[i + 2] === '在' && s[i - 1] === '没',
    // 从中选择·两者中选의 中(zhōng)을 当选 뜻 中选(zhòng)이 가로챈다 — 단어는 앞에 이 글자가 없을 때만 묶고, 글자 규칙('中')도 같은 꼴을 비켜 간다
    '中选': (s, i) => has('从者其之间当个期', s[i - 1] || '') || has('出拔择取用定', s[i + 2] || ''), // 期中选举·从中选出
    // 사전 단어가 앞뒤 글자의 읽기를 가로채는 꼴 — 단어를 묶지 않고 글자 규칙에 맡긴다
    '可不': (s, i) => !has('是么嘛吗', s[i + 2] || ''), // 可不容易는 kě bù. 可不是만 굳은 말
    '起来': (s, i) => s[i - 1] === '一', // 一起来吧(함께 와)의 来는 lái
    '真相': (s, i) => s[i - 1] === '认', // 认真相信: 认真 + 相信
    '故都': (s, i) => s[i - 1] === '事', // 事故都发生: 事故 + 都
    '打转': (s, i) => s[i + 2] === '向', // 打转向灯: 打 + 转向灯
    '栓塞': (s, i) => has('进入', s[i + 2] || ''), // 螺栓塞进去: 螺栓 + 塞进
    '系好': (s, i) => s[i - 1] === '维', // 维系好: 维系 + 好
    '种植': (s, i) => has('这那某各每哪一', s[i - 1] || '') && s[i + 2] === '物', // 这种植物: 这种 + 植物
    '著作': (s, i) => s[i - 1] === '味', // 意味著作: 意味著 + 作
    '得知': (s, i) => s[i + 2] === '道', // 她得知道(děi 知道)는 得知(알게 되다)가 아니다
    '发网': () => true, // 引发网民·触发网络·散发网址의 发 + 网…이라 늘 막는다. 발망(헤어네트)은 드물다
    '分相': () => true, // 十分相似·部分相信처럼 앞 단어 끝 分 + 相… 을 가로챈다. 전기 용어 分相은 드물어 늘 막는다
    '间隔': (s, i) => (s[i - 1] === '之' && has('着了过', s[i + 2] || '')) || has('音壁板', s[i + 2] || ''), // 卫生间隔音·洗手间隔板(화장실 + 방음)
    '好奇': (s, i) => s[i + 2] === '怪',
    '瓶塞钻': (s, i) => has('开进透穿破不出入孔洞了过得', s[i + 3] || ''), // 把瓶塞|钻开: 마개를 뚫다(zuān). 코르크 따개만 zuàn
    '柏柏尔': () => true, // 사전은 bò bò ěr지만 Berber는 bǎi bǎi ěr — 글자 규칙(柏)이 읽도록 단어를 늘 막는다
    '分差': (s, i) => s[i - 1] === '十' || s[i - 1] === '四' || s[i + 2] === '距', // 十分差(매우 나쁘다)·四分差(사분위): 앞 단어 + 差, 积分差距: 分 + 差距. 점수차 分差는 chā
    '下边': (s, i) => s[i - 1] === '边' && isHan(s[i + 2] || ''), // 边下边清·边下边说(~하면서 ~하다): 边 + 下 + 边 + 동사. 下边(아래쪽)이 뒤 边의 읽기를 경성으로 덮는다
    '好处': (s, i) => has('理置', s[i + 2] || ''), // 很好处理·办好处理(好+处理): 好处 단어가 处理의 처를 가로챈다. 好处，理由처럼 구두점이 끼면 그대로
    '到处': (s, i) => has('理置', s[i + 2] || ''), // 送到处理中心(到+处理)
    '分拆': () => true, // 사전은 fèn chāi지만 fēnchāi(분사·분할). 部分拆除는 部分이 먼저 잡아 영향 없다
    '上载': (s, i) => !has('有明', s[i + 2] || ''), // 사전은 zǎi지만 upload는 zài(载 규칙). 报纸上载有는 zǎi
    '沙加缅度': () => true, // 사전은 duó지만 Sacramento는 dù — 글자 규칙(度)이 읽도록 막는다
    // 当好学济南交警(본보기를 잘 배우다)는 当好 + 学. 相当好学·正当好学는 그대로 hàoxué
    '好学': (s, i) => (s[i - 1] === '当' && !has('相正', s[i - 2] || '')) || has('校府区习', s[i + 2] || '') || (s[i - 1] === '上' && s[i - 2] !== '向') || (s[i - 1] === '不' && !has('的者生习之', s[i + 2] || '')), // 好学校·考上好学府·好学区·把握好学习는 好 + 学校·学府·学区·学习. 孩子上好学(좋은 학교에 다니다)도 hǎo, 단 积极向上好学는 向上 + 好学(hào). 不好学(배우기 어렵다)는 hǎo xué
    '酒吧': (s, i) => s.slice(Math.max(0, i - 4), i).indexOf('喝') >= 0,
    '了无': (s, i) => isHan(s[i - 1] || '') && has('线罪法', s[i + 2] || ''), // 发布了无法…: 了 + 无法
    '了结': (s, i) => isHan(s[i - 1] || '') && has('局果', s[i + 2] || ''),
    '了事': (s, i) => isHan(s[i - 1] || '') && has('实情故业件项物', s[i + 2] || ''),
    '得出': (s, i) => _deiLeave(s, i) || _deComplOut(s, i) || has('说看想做猜听', s[i - 1] || '') || (has('来去', s[i + 2] || '') && isHan(s[i - 1] || '') && !has('我你他她它们谁也就都还已又才这那您咱没有不别未再于', s[i - 1]) && clauseEnd(s[i + 3] || '')), // 画得出来吗: 得出来가 절 끝에서 닫히면 画 + 得(de) + 出来. 他得出来的结论(dé)은 的가 이어 그대로
    '习得': (s, i) => isHan(s[i - 2] || '') && has('很不太真', s[i + 2] || ''),
    '得分': (s, i) => has('类清辨开析享', s[i + 2] || ''),
    '出差': (s, i) => s[i + 2] === '错' || (s[i + 2] === '评' && !has('估审议定选价测比委级奖析述判标', s[i + 3] || '')), // 给出差评. 出差评估은 출장
    '中招': (s, i) => has('营院部区团队局内', s[i - 1] || ''),
    // 共同行动·会同行政: 共同·会同 + 行动·行政. 同行 자체의 xíng·háng은 _tongHang이 정한다
    '同行': (s, i) => (s[i - 1] === '形' && has('尸屍', s[i + 2] || '')) || has('动政', s[i + 2] || ''),
    '何处': (s, i) => has('理置罚', s[i + 2] || ''),
    // 今天分享·两天分别·秋天分娩: X天 + 分…(fēn)를 天分(tiānfèn 타고난 소질)이 가로챈다
    '天分': (s, i) => s[i + 2] === '为' || has('今明昨每当', s[i - 1] || '') || has('享别派娩钟配析开', s[i + 2] || ''),
    // 应时刻关注·应承担: 조동사 应(yīng) + 时刻·承担이라 应时(yìngshí 때맞춰)·应承(yìngchéng 승낙)으로 묶지 않는다
    // 水分子·糖分子: X + 分子를 水分·糖分이 가로챈다
    '水分': (s, i) => s[i + 2] === '子' && !has('女公', s[i + 3] || ''),
    '糖分': (s, i) => s[i + 2] === '子' && !has('女公', s[i + 3] || ''),
    '盐分': (s, i) => s[i + 2] === '子' && !has('女公', s[i + 3] || ''),
    '养分': (s, i) => s[i + 2] === '子' && !has('女公', s[i + 3] || ''),
    // 之后传至欧洲: 后 + 传至(chuán)를 后传(zhuàn 속편)이 가로챈다
    '后传': (s, i) => (has('位给授', s[i + 2] || '')) || has('至到入', s[i + 2] || ''),
    '都会区': (s, i) => has('分别域隔划', s[i + 3] || ''), // 人们都会区分: 都(dōu) 会 + 区分
    '大都会区': (s, i) => has('分别域隔划', s[i + 4] || ''),
    '跨行': (s, i) => has('政走驶进动军为', s[i + 2] || ''), // 跨行政区·跨行为는 xíng
    '切好': (s, i) => has('一亲密迫确贴恳深急殷反热', s[i - 1] || ''), // 一切好·亲切好客는 qiè
    // 决定都去·评定都属于: X定 + 都(dōu)를 定都(dìngdū)가 가로챈다. 定都在·定都于는 그대로.
    // X定이 띄어쓰기 단어면 막는다. 글자 목록은 단어 목록에 없는 말(商定·锁定·敲定·审定·说定) 몫
    '定都': (s, i) => (isHan(s[i - 1] || '') && _loadWordSet() && _wordCost.has(s[i - 1] + '定')) || has('决确坚肯否一稳固设约认特规锁鉴铁说评判协指内待暂选裁假既安拟限预商订测注敲立估勘审', s[i - 1] || '') || has('不会是要有可很能没得已将该跟和与被还也就', s[i + 2] || '') || (s[i + 2] === '应' && has('该当', s[i + 3] || '')), // 定都应天府의 应은 지명이라 应该·应当만
    '散茶': (s, i) => has('分解扩发驱疏溃走四失', s[i - 1] || ''), // 分散茶叶: 分散 + 茶叶
    '转转': (s, i) => has('周扭运好反中旋回流逆倒移辗', s[i - 1] || '') || has('为向变型移让化成入', s[i + 2] || ''), // 周转转为: 周转 + 转为
    '假而': (s, i) => s[i - 1] === '天', // 多了一天假而…: 휴가 假 + 접속사 而
    '应时': (s, i) => has('刻时常', s[i + 2] || ''),
    '应承': (s, i) => has('担受认诺继揽袭', s[i + 2] || ''),
    // 就得起床·，得起诉: "~해야 한다"(děi) + 起…를 得起(de qǐ)가 가로챈다. 还得起房贷(갚을 수 있다)·经得起는 그대로
    '得起': (s, i) => !has('经禁付担打请买用赔告耗拖惹陪', s[i - 1] || '') && (has('就也都', s[i - 1] || '') || has('床身早', s[i + 2] || '') || (s[i + 2] === '诉' && s[i + 3] !== '讼')), // 付得起诉讼费·耗得起诉讼처럼 동사 + 得起 + 诉讼은 가능보어
    '色相': (s, i) => has('同似近反对当信', s[i + 2] || ''), // 颜色相同
    // pinyin-hijack-check로 뽑은 가로채기(앞 단어 끝 글자나 뒤 단어 첫 글자를 사전 단어가 끌어간다). 나온 횟수가 많은 꼴부터
    '要是': (s, i) => has('主重首需只必', s[i - 1] || ''), // 主要是·重要是·需要是: X要 + 是(shì). 你要是不去(대명사 뒤)는 그대로
    '当作': (s, i) => s[i - 1] === '担', // 担当作为: 担当 + 作为
    '个儿子': (s, i) => has('一二两三四五六七八九十几这那每', s[i - 1] || ''), // 两个儿子: 两个 + 儿子
    '选中': (s, i) => has('大初普海竞评预直民', s[i - 1] || ''), // 大选中: 大选 + 中(zhōng)
    '考中': (s, i) => has('大高', s[i - 1] || '') && !has('了过进举秀状榜', s[i + 2] || ''), // 大考中: 大考 + 中. 考中了进士(합격)는 그대로
    '料中': () => true, // 史料中·资料中·材料中: X料 + 中(zhōng). 料中(예측이 맞다)은 드물어 늘 막는다
    '在行': (s, i) => isHan(s[i + 2] || '') && !has('的伍啊呀吧呢嘛了', s[i + 2]), // 在行政·在行至·在行刺: 在 + 行(xíng)…. 他很在行。·不在行啊·不在行的(전문가)·在行伍(háng)은 묶은 채로
    '国都': (s, i) => has('各全中外本该美英法德日韩俄', s[i - 1] || '') && !has('城市', s[i + 2] || ''), // 全国都·中国都: X国 + 都(dōu)
    '帝都': (s, i) => has('皇君', s[i - 1] || ''), // 皇帝都: 皇帝 + 都
    // 温暖和感动·全球变暖和海水酸化: X暖 + 和(hé). 天气变暖和了(nuǎnhuo)는 球·候 뒤가 아니거나 뒤에 了 같은 말이 와 그대로
    '暖和': (s, i) => has('温取', s[i - 1] || '') || (s[i - 1] === '变' && has('球候', s[i - 2] || '') && isHan(s[i + 2] || '') && !has('了的起些多一点着又很', s[i + 2])),
    '地和': () => true, // 根据地和·山地和: X地 + 和(hé). 단어로 묶을 일이 없다
    '党参': (s, i) => has('议政加与选观战谋', s[i + 2] || ''), // 共和党参议员: 党 + 参议员. 약재 党参은 그대로
    '空地': (s, i) => s[i - 1] === '育', // 育空地区: 育空(Yukon) + 地区
    '只要': (s, i) => s[i + 2] === '求', // 只要求被告: 只 + 要求
    '供物': (s, i) => s[i - 1] === '提', // 提供物业: 提供 + 物业
    '女红': (s, i) => s[i + 2] === '军', // 女红军: 女 + 红军
    '本处': (s, i) => s[i - 1] === '基', // 基本处于: 基本 + 处于
    '本相': (s, i) => s[i - 1] === '基', // 基本相似: 基本 + 相似
    '间或': (s, i) => has('时区空期', s[i - 1] || '') || s[i + 2] === '者', // 时间或空间·区间或者: …间 + 或
    '间使': (s, i) => s[i - 1] === '时', // 长时间使用: 时间 + 使用
    '过分': (s, i) => has('通经', s[i - 1] || ''), // 通过分析·经过分类: 通过·经过 + 分…(fēn). 不过分(지나치지 않다 guòfèn)는 그대로
    '少年': (s, i) => has('不很多减较太最', s[i - 1] || ''), // 不少年轻人·很少年轻人: X少 + 年轻. 青少年·少年时代는 그대로(shào)
    // 比去年少·今年少雨·近年少见·比上年少了·比前几年少: X年 + 少(shǎo). 青年少女도 青年 + 少女. 年少无知·年少时·当年少帅·年少将军은 그대로(shào)
    '年少': (s, i) => !has('帅爷将校尉东主', s[i + 2] || '') && (has('去今往前明近多常每历同当全半隔青中老壮童', s[i - 1] || '') || /比[上去今前往昨同头几一两三四五六七八九十多0-9０-９]{0,3}$/.test(s.slice(Math.max(0, i - 4), i).join(''))),
    '因为': (s, i) => s[i - 1] === '原' && !has(WEI4_NEXT, s[i + 2] || ''), // 原因为A: 原因 + 为(wéi, 아래 '为' 규칙). 原因为什么·因为는 그대로
    '少校': (s, i) => s[i - 1] === '减' && s[i + 2] === '正', // 减少|校正은 계급 少校가 아니다
    '校正': (s, i) => has('学军高该本我母全各分', s[i - 1] || '') || _rankThenZheng(s, i), // 学校正常·高校正在·该校正门: X校 + 正… (교정하다 校正 jiàozhèng은 그대로)
    '应选': (s, i) => (s[i + 2] === '用') || s[i + 2] === '择', // 应选择合适的方法: 应(yīng) + 选择
    '至当':(s, i) => s[i - 1] === '截' || has('地天日时晚', s[i + 2] || ''), // 截至当地时间·送至当地: 至 + 当地(dāng)
    '上将': (s, i) => has('马早晚夜身会网路街地桌', s[i - 1] || '') || _abstractShang(s, i), // 马上将·晚上将: X上 + 将(jiāng). 군 계급 上将은 그대로
    '上将军': _abstractShang,
    // 검수 답 파일(엄격 1~5번 리스트)에서 뽑은 가로채기: 앞 단어 끝 글자 + 뒤 글자가 엉뚱한 단어로 묶이는 꼴
    '人参': (s, i) => s[i + 2] === '与', // 有人参与: 人 + 参与
    '高丽': (s, i) => s[i - 1] === '琴', // 斯琴高丽(배우 이름)는 Gāolì, 고려 高丽 Gāolí는 그대로
    '藏文': (s, i) => has('隐收珍埋躲馆库私典窝', s[i - 1] || '') || has('物件献', s[i + 2] || ''), // 隐藏文件·馆藏文物: 藏 + 文 (티베트 문자 藏文 Zàngwén은 그대로)
    '曾参': (s, i) => has('加与考观战军赛政选展演训谋', s[i + 2] || ''), // 曾参加·曾参与: 曾 + 参加 (공자 제자 曾参은 그대로)
    '将领': (s, i) => s[i + 2] === '先', // 他们将领先于: 将 + 领先
    // 车门将会打开·部门将·澳门将·厦门将: X门 + 将(jiāng). 把门将要关上은 뒤의 要+여닫음으로 가른다(把门将换下은 골키퍼). 大门将은 加拿大 뒤만 골키퍼
    '门将': (s, i) => has('部专车澳厦房屋铁殿闸', s[i - 1] || '') || (s[i - 1] === '大' && s[i - 2] !== '拿') || (s[i - 1] === '把' && s[i + 2] === '要' && has('关开锁打闭', s[i + 3] || '')),
    '主将': (s, i) => has('民业车店雇房货船户摊卖买债道自公君地事盟', s[i - 1] || ''), // 业主将·车主将·东道主将·民主将: X主 + 将(jiāng). 주장 主将은 그대로
    '分行': (s, i) => s[i + 2] === '为', // 划分行为: 划分 + 行为
    '外行': (s, i) => has('星贿山文', s[i + 2] || ''), // 系外行星·对外行贿·郊外行山·对外行文
    // 不许外传·海外传教·对外传道(chuán): 앞이 방향·부정·동사 꼴일 때만 끊는다. 游戏外传·大量的外传(외전 zhuàn)은 묶은 채로
    '外传': (s, i) => has('对向海国往境曾许不未如勿禁', s[i - 1] || ''),
    // 大都为·大都认为(대부분 dōu): 뒤에 서술어가 오면 끊는다. 元의 수도·관직(至大都任官·开大都的·大都城·大都督·大都护·大都会)은 묶은 채로 dū. 大都自律처럼 뉴스에 흔한 꼴이 위키의 在大都自由传教보다 우선
    '大都': (s, i) => isHan(s[i + 2] || '') && !has('的城路督护会市附任府皇', s[i + 2]) && s[i - 1] !== '元',
    // 基本行军: 基本 + 行军. 앞 글자 + 本이 단어면 本行(본업)으로 묶지 않는다
    '本行': (s, i) => isHan(s[i - 1] || '') && _loadWordSet() && _wordCost.has(s[i - 1] + '本'),
    '车行': (s, i) => has('驶半不至约了', s[i + 2] || ''), // 车行驶在路上·车行半个小时·车行不到两小时: 차가 가다 xíng
    '重重': (s, i) => s[i + 2] === '地' || (s[i + 2] === '的' && _heavyAt(s, i + 3)), // 重重地关上门·重重的购物袋: zhòngzhòng (困难重重·重重的困难은 단어 그대로 chóngchóng)
    '为数': (s, i) => has('百千万亿十字据学理目条个', s[i + 2] || ''), // 为数百万人·为数字人提供: 为 + 数百万·数字 (为数众多·为数不多(wéi shù)는 그대로)
    // 他们会长时间地·不会长久·会长期住在这里: 会 + 长(오래)가 会长(회장)으로 묶인다. 会长期望(회장이 기대)만 남긴다
    '会长': (s, i) => s[i + 2] === '时' || has('久寿', s[i + 2] || '') || (s[i + 2] === '期' && !has('望待盼许', s[i + 3] || '')),
    // 造成长期损害·形成长久的关系: 造成·形成 + 长期(오랜)가 成长(성장)으로 묶인다. 成长期(성장기)는 앞이 造·形·促이 아니라 그대로
    '外地': (s, i) => has('意例之', s[i - 1] || '') && !has('人区点方址带', s[i + 2] || ''), // 意外地掉进·无一例外地: 意外 + 地(부사)
    '地下': (s, i) => (has('著着', s[i - 1] || '') && s[i - 2] === '显') || _diAdvVerb(s, i), // 显著地下降: 显著 + 地(부사) + 下降. 地下(지하)가 地를 가로챈다
    // 摆成|长方体·折成|长方形: 결과보어 成과 모양 단어를 살리고 成长方向·成长型은 그대로 둔다.
    '成长': (s, i) => (has('造形促酿达完', s[i - 1] || '') && has('久期寿', s[i + 2] || '')) ||
      (has('摆折剪裁切捏擀排拼搭压画做制磨削砌围刻铸叠', s[i - 1] || '') && s[i + 2] === '方' && has('形体', s[i + 3] || '')),
    // 应证了我的想法·应证明: 应证(yìngzhèng)는 验证·证实의 뜻이라 뒤에 明·实·据가 오면 应 + 证明·证实·证据. 应征求意见의 应征도 같다
    '应证': (s, i) => has('明实据', s[i + 2] || ''),
    '应征': (s, i) => s[i + 2] === '求',
    '应徵': (s, i) => s[i + 2] === '求',
    '将尽': (s, i) => has('可快量管早', s[i + 2] || ''), // 将尽可能: 将 + 尽可能
    '用尽': (s, i) => has('可快量管早', s[i + 2] || ''), // 用尽可能少: 用 + 尽可能
    '供给': (s, i) => s[i - 1] === '提' || has('我你他她它们人', s[i + 2] || ''), // 提供给他们: 提供 + 给
    '散剂': (s, i) => s[i - 1] === '分', // 分散剂: 分散 + 剂
    '须发': (s, i) => s[i + 2] === '生', // 必须发生: 必须 + 发生
    '美发': (s, i) => has('展生现', s[i + 2] || ''), // 全美发展: 全美 + 发展
    '系在': (s, i) => s[i - 1] === '星', // 星系在这里: 星系 + 在
    '结了': (s, i) => s[i - 1] === '总', // 总结了问题: 总结 + 了
    '结出': (s, i) => s[i - 1] === '总', // 总结出两三条: 总结 + 出
    '生还': (s, i) => has('在是有没能不', s[i + 2] || ''), // 医生还在: 医生 + 还在
    // 分配给你·支配给: 앞 글자 + 配가 단어(分配·支配·搭配)면 配给(pèijǐ 배급)로 묶지 않는다 — 给는 gěi
    // 上海市长宁区·长沙市长沙县: 市长(시장)이 市 + 长宁·长沙·长春(지명 cháng)을 가로챈다. 市长宁愿·市长宁可(시장은 차라리)는 그대로
    '市长': (s, i) => has('宁沙春安', s[i + 2] || '') && !has('愿可肯死', s[i + 3] || ''),
    '配给': (s, i) => isHan(s[i - 1] || '') && _loadWordSet() && _wordCost.has(s[i - 1] + '配'),
    // 梳理发布·厚植发展: 理发·植发(fà)이 앞 단어 끝 글자 + 发布·发展(fā)을 가로챈다 — 发 + 뒤 글자가 단어면 묶지 않는다(理发店·理发师는 그대로)
    '理发': (s, i) => isHan(s[i + 2] || '') && _loadWordSet() && _wordCost.has('发' + s[i + 2]),
    '植发': (s, i) => isHan(s[i + 2] || '') && _loadWordSet() && _wordCost.has('发' + s[i + 2]),
    // 杠杆倍数出现·人数出席·指数出台: 앞 글자 + 数가 단어(倍数·人数·指数)면 명사 数(shù)라 数出(shǔchū 세어 내다)로 묶지 않는다. 他数出了·数出来는 그대로
    // 倍는 띄어쓰기 단어 목록에 倍数가 없어서 따로 둔다
    '数出': (s, i) => s[i - 1] === '倍' || (isHan(s[i - 1] || '') && _loadWordSet() && _wordCost.has(s[i - 1] + '数')),
    // 长方形和面积·牛奶和面包·和面试官: 和面(huómiàn 반죽하다)이 접속사 和(hé) + 面积·面包·面条·面试를 가로챈다 — 面 + 뒤 글자가 단어면 묶지 않는다. 米饭和面·大米和面은 "밥과 국수"
    // 把画卷了起来·把画卷好(그림을 말다): 把 + 画 + 卷 + 了·起·好는 画卷(그림 두루마리) 한 단어가 아니다
    '画卷': (s, i) => s[i - 1] === '把' && has('了起好', s[i + 2] || ''),
    // 乌军还击落了·还击败了对手: 부사 还(hái) + 击落·击败가 还击(huánjī 반격하다)에 먹힌다. 还击落空·还击落败와 自卫还击毙敌는 반격
    '还击': (s, i) => (has('沉败毙毁', s[i + 2] || '') || (s[i + 2] === '落' && !has('空后败下', s[i + 3] || ''))) && s.slice(Math.max(0, i - 2), i).join('') !== '自卫',
    // 担任鲁豫两省·现任志强公司: 직책 말의 任에 뒤 지명·이름이 붙은 꼴이라 인명(任 rén)이 아니다
    '任鲁豫': _afterPost, '任志强': _afterPost, '任弼时': _afterPost,
    // 理解晓东的心情·讲解晓东南亚 / 这种师道尊严 / 小燕王子 / 古朴宝剑·淳朴信惠: 앞말의 끝 글자를 이름이 가로챈다
    '解晓东': (s, i) => has('了理讲注详图分见误调', s[i - 1] || ''),
    '种师道': (s, i) => has('这各那某此哪一', s[i - 1] || '') || s[i + 3] === '尊',
    '燕王': (s, i) => has('小紫飞海雨乳', s[i - 1] || ''),
    '朴宝剑': (s, i) => s[i - 1] === '古',
    '朴信惠': (s, i) => s[i - 1] === '淳',
    // 刘燕军·张燕青: 성 뒤의 燕은 이름자(yàn)라 연나라가 아니다
    '燕军': _afterSurname, '燕青': _afterSurname,
    // 韩国行李敏镐: 行李(xíngli)가 이름의 성 李를 가로챈다
    '行李': (s, i) => s.slice(i + 2, i + 4).join('') === '敏镐',
    '和面': (s, i) => (isHan(s[i - 1] || '') && s[i + 2] === '积') || has('米饭', s[i - 1] || '') || has('部授漆谈酱对临向貌孔类', s[i + 2] || '') || (isHan(s[i + 2] || '') && _loadWordSet() && (_wordCost.has('面' + s[i + 2]) || _words.has('面' + s[i + 2]))),
    // 画框比画还值钱·好比画配了框子: 比 + 画(그림)인데 比画(bǐhua 손짓하다)가 가로챈다. 손짓 뜻은 比画着·比画了一下·比画起来처럼 뒤가 이 글자들
    '比画': (s, i) => !has('着了起一两下几得', s[i + 2] || ''),
    '会计': (s, i) => s[i + 2] === '算' || (s[i + 2] === '划' && s[i + 3] !== '拨'), // 就会计算·冬奥会计划: 会 + 计算·计划. 会计划拨(회계 + 划拨)는 그대로
    '成分': (s, i) => s[i + 2] === '析' || (s[i + 2] === '子' && !has('女公', s[i + 3] || '')), // 养成分析·构成分子: 养成·构成 + 分析·分子
    // 制定分领域·决定分头·否定分子: X定 + 分. 定分(fèn) 단어는 定分止争처럼 뒤에 止나 문장부호가 올 때만 남는다
    '定分': (s, i) => isHan(s[i + 2] || '') && s[i + 2] !== '止' && !(s[i + 2] === '子' && has('女公', s[i + 3] || '')),
    // 加强行业·做强行业: X强 + 行业
    '强行': (s, i) => has('加增做更最补', s[i - 1] || '') && s[i + 2] === '业',
    // 促进行业·推进行业: X进 + 行业. 先进行业务는 进行
    '进行': (s, i) => s[i + 2] === '业' && (has('促推增引改跟演', s[i - 1] || '') || (s[i - 1] === '先' && !has('务绩', s[i + 3] || ''))),
    '丽水': (s, i) => has('美秀华绚艳瑰佳壮', s[i - 1] || ''), // 美丽水细胞: 美丽 + 水X
    // 发放给水库·付钱给水门案·给水利局: 给 + 水X(gěi). 给水泵·给水管(급수)는 단어 그대로
    '给水': (s, i) => /^(?:库|利[部局厅]|电[站公企]|门案|产[业养品]|稻|果)/.test(s.slice(i + 2, i + 4).join('')),
    '干支': (s, i) => s[i + 2] === '流', // 干支流: 干流 + 支流
    '重创': (s, i) => s[i + 2] === '造', // 尊重创造者: 尊重 + 创造
    '校对': (s, i) => s[i - 1] === '学', // 学校对我: 学校 + 对
    '干饭': (s, i) => s[i + 2] === '人' || has('来去', s[i - 1] || '') || s.slice(Math.max(0, i - 2), i).join('') === '天天', // 天天来干饭·干饭人(속어 gàn fàn). 吃干饭·稀饭干饭는 gān
    // 交易量规模·定量计算·高通量测序·数量程度: X量 + 뒷말
    '量规': (s, i) => has('模定则范划格律', s[i + 2] || ''), '量计': (s, i) => has('算划入为费', s[i + 2] || ''),
    '量程': (s, i) => s[i + 2] === '度', '量测': (s, i) => has('试序定算', s[i + 2] || ''),
    // 检测量·监测量·可观测量: 검사한 양. 检测量具·客观测量은 그대로
    '测量': (s, i) => has('检监', s[i - 1] || '') || (s[i - 1] === '观' && s[i - 2] === '可'),
    '量瓶': (s, i) => has('限重', s[i - 1] || ''), '量杯': (s, i) => has('限重', s[i - 1] || ''),
    '量表': (s, i) => has('音向', s[i - 1] || ''), // 音量表示·向量表: 音量·向量 + 表
    '正切': (s, i) => s[i + 2] === '实', // 正切实地: 正 + 切实
    '西藏': (s, i) => s[i - 1] === '东', // 东西藏起来
    '间作': (s, i) => s[i - 1] === '之' || has('为出者战用例', s[i + 2] || ''), // 之间作选择·之间作出: 之间 + 作
    '发小': (s, i) => s[i - 1] === '事' || has('区组型', s[i + 2] || ''), // 事发小区·研发小组: 事发 + 小区
    '西打': (s, i) => !has('果喝瓶罐杯', s[i - 1] || '') && isHan(s[i + 2] || ''), // 苏西打破·东西打造: 사이다(西打)는 음료 앞말 뒤나 말끝에서만
    // 一个|人·3个|人·三个|性格: 수사(아라비아 숫자 포함)·지시어 뒤의 个는 양사(경성)라 个人·个性·个子 단어로 묶지 않는다
    '个人': (s, i) => (/[0-9]/.test(s[i - 1] || '') || has('一二两三四五六七八九十几半多每这那哪某', s[i - 1] || '')),
    '个子': (s, i) => (/[0-9]/.test(s[i - 1] || '') || has('一二两三四五六七八九十几半多每这那哪某', s[i - 1] || '')),
    '个别': (s, i) => (/[0-9]/.test(s[i - 1] || '') || has('一二两三四五六七八九十几半多每这那哪某', s[i - 1] || '')),
    '个性': (s, i) => (/[0-9]/.test(s[i - 1] || '') || has('一二两三四五六七八九十几半多每这那哪某', s[i - 1] || '')),
    '个体': (s, i) => (/[0-9]/.test(s[i - 1] || '') || has('一二两三四五六七八九十几半多每这那哪某', s[i - 1] || '')),
    '个头': (s, i) => (/[0-9]/.test(s[i - 1] || '') || has('一二两三四五六七八九十几半多每这那哪某调掉点磕抬回剃洗理探', s[i - 1] || '')), // 调个头·点个头은 동사+个+头
    '个数': (s, i) => (/[0-9]/.test(s[i - 1] || '') || has('一二两三四五六七八九十几半多每这那哪某', s[i - 1] || '')),
    '个儿': (s, i) => (/[0-9]/.test(s[i - 1] || '') || has('一二两三四五六七八九十几半多每这那哪某', s[i - 1] || '') || has('科童', s[i + 2] || '')), // 挂个儿科
    '个中': (s, i) => (/[0-9]/.test(s[i - 1] || '') || has('一二两三四五六七八九十几半多每这那哪某', s[i - 1] || '')),
    '个位': (s, i) => (/[0-9]/.test(s[i - 1] || '') || has('一二两三四五六七八九十几半多每这那哪某', s[i - 1] || '')),
    '个税': (s, i) => (/[0-9]/.test(s[i - 1] || '') || has('一二两三四五六七八九十几半多每这那哪某', s[i - 1] || '')),
    '个案': (s, i) => (/[0-9]/.test(s[i - 1] || '') || has('一二两三四五六七八九十几半多每这那哪某', s[i - 1] || '')),
    '星相': (s, i) => has('同似近反对当信', s[i + 2] || ''), // 木星相当
    '意为': (s, i) => (s[i - 1] === '一' || s[i - 1] === '心') || has('愿全实特故刻', s[i - 1] || ''), // 全心全意为·真心实意为·特意为: X意 + 为(wèi)
    // 目标的物价처럼 目标 + 的物…: 目标가 단어 표에 없어(기본 읽기와 같음) 标的物가 标를 먼저 잡는다
    // 作为人类的一分子(한 구성원): 分子(분자)가 묶으면 fēn이 된다
    '分子': (s, i) => _isMemberFen(s, i),
    // 本书中标有·图中标明(~에 표시된): 中标(낙찰)가 가로챈다
    '中标': (s, i) => _isMarkedIn(s, i),
    '标的物': (s, i) => has('目指商招投竞中夺', s[i - 1] || ''),
    '标的额': (s, i) => has('目指商招投竞中夺', s[i - 1] || ''),
    '其标的': (s, i) => s[i - 1] === '尤', // 尤其标的地方: 尤其 + 标(표시하다)的
    // 新鲜有机·快乐舞蹈·讨论著처럼 앞 단어(읽기가 기본과 같아 단어 표에 없음)의 끝 글자를 뒤 단어가 가로챈다
    '鲜有': (s, i) => s[i - 1] === '新',
    '乐舞': (s, i) => has('快欢喜安和娱', s[i - 1] || ''),
    '论著': (s, i) => has('讨争议辩评谈探推', s[i - 1] || ''),
    '重五': (s, i) => _weightAfter(s, i + 1),
    '重九': (s, i) => _weightAfter(s, i + 1),
    '为人': (s, i) => has(WEI_REN_WEI4, s[i + 2] || ''),
    '的确': (s, i) => has('切定认立', s[i + 2] || '') || (s[i + 2] === '实' && isHan(s[i - 1] || '') && !has('我你他她它这那王李张', s[i - 1]) && !has('惠用在现力际行', s[i + 3] || '')), // 的确定·他说的确实: 的 + 确定·确实
    '作兴': (s, i) => has('趣致', s[i + 2] || ''), // 写作兴趣·工作兴趣: 作 + 兴趣. 兴奋·不作兴은 그대로
    // 把手洗干净·把手举起来: 把 + 手 + 손동작. 손잡이(把手)는 앞에 门·个·了처럼 꾸미는 말이 오거나 동작이 안 붙는 꼴이라 그대로 둔다. 松·按·握·拉은 손잡이에도 붙어 뺐다
    '把手': (s, i) => (/^[12]$/.test(s[i - 1] || '') && !/\d/.test(s[i - 2] || '') && _isRankHand(s.slice(0, i - 1).join(''), s.slice(i).join(''))) || has('洗举放伸插搭缩背撒擦揣叠抬捂塞摊扬挥抽拿递弄', s[i + 2] || '') && !has('门车桶个的了有住着这那制铜木铁屉窗柜箱壶杯号', s[i - 1] || ''),
    '假发': (s, i) => s[i + 2] === '票', // 假发票: 假 + 发票
    '年假': (s, i) => _yearsFake(s, i + 1),
    '批假': (s, i) => has('发货币药证钞', s[i + 2] || '') || (has('一二两三四五六七八九十几这那多整首数0123456789', s[i - 1] || '') && isHan(s[i + 2] || '') && !has('期了的吗吧呢', s[i + 2])), // 一批假发票·那批假口罩: 수량 + 批 + 假. 休假 승인(批假)은 앞에 수량이 없다
    '几米': (s, i) => !/^的?(?:漫画|绘本|作品|画|书|書)/.test(s.slice(i + 2, i + 5).join('')) && !/[作画]家$/.test(s.slice(Math.max(0, i - 2), i).join('')), // 几米远은 jǐ, 작가 几米(Jimmy)만 jī
    '极差': (s, i) => !has('为是值', s[i + 2] || ''), // 服务极差(chà)와 통계의 极差(범위)
    '将就': (s, i) => isHan(s[i + 2] || '') && !has('着了吧一用吃住的呢过将使能点些穿凑种', s[i + 2]), // 双方将就…: 将 + 就
    '首都': (s, i) => has('元榜祸魁岁', s[i - 1] || ''), // 两国元首都谈到了…·位居榜首都是: X首 + 都(dōu)
    '落地': (s, i) => s[i - 1] === '利' && (has('脆净', s[i - 2] || '') || !isHan(s[i - 2] || '') || has('他她它们我你', s[i - 2])), // 干脆利落地抽身: 利落 + 地(부사 de). 有利落地·利于落地는 落地(착륙·시행)
    '目的': (s, i) => has('夺注醒瞩刺悦', s[i - 1] || '') || (has('品剧节栏曲篇', s[i - 1] || '') && !has('是在就', s[i + 2] || '') && !(s[i - 1] === '品' && has('产商药食礼用物样成作精', s[i - 2] || ''))) || (s[i - 1] === '入' && s[i - 2] === '堪'), // 不堪入目的도 // 引人注目的是·醒目的·赏心悦目的: X目 + 的. 部分品目的征税·节目的播出(X目 + 的)는 묶고, 本节目的是·该产品目的是(목적)는 뒤 글자로 남긴다
    // 孩子|母乳·稻子|时·镜子|细·院子|实·句子|实际 — X子(경성 접미사) 뒤 단어가 子로 시작할 때 子를 가로챈다. 男子·分子 같은 子 앞 글자는 단어 표가 먼저 잡는다
    '子母': (s, i) => isXZi(s[i - 1] || ''),
    '子时': (s, i) => isXZi(s[i - 1] || ''),
    '子实': (s, i) => isXZi(s[i - 1] || ''),
    '子细': (s, i) => isXZi(s[i - 1] || ''),
    '子女': (s, i) => s[i - 1] === '儿'
  };

  // 성씨 + 호칭(先生·老师·女士·小姐·教授·博士)이거나 姓 바로 뒤 글자(他姓单)이고 — 曾·单·任이 쓴다.
  // 호칭 쪽은 앞이 문장 첫머리거나 的是叫姓 같은 말일 때
  const VERB_BEFORE = '请';
  // 招领处·询问处·接待处·信号灯处처럼 창구·지점을 가리키는 处(chù). i는 处 자리, 뒤가 处理·处置·处于면 동사다
  function _isDeskChu(s, i) {
    return /(?:招领|询问|咨询|接待|阳穴|灯|转弯)$/.test(s.slice(Math.max(0, i - 2), i).join('')) && !has('理置分罚于世事', s[i + 1] || '');
  }
  // 以实际行动为完善全球科技治理注入确定性: 为 뒤가 "이루려는 일" + 같은 절의 해 주는 동사. 以此为基础提供…는 基가 삼는 대상이라 제외.
  // 읽기가 확실해 밑줄도 안 단다(_guessDefault)
  function _weiPurposeSure(s, i) {
    return !has(WEI_AS_NEXT, s[i + 1] || '') && /^(?:完善|推进|推动|促进|加快|加强|助力|保障|维护|落实|深化|巩固|增进|提升|改善|构建|繁荣|破解|化解|缓解)[^，。；！？,.;!?]{0,12}?(?:注入|提供|奠定|贡献|增添|带来|创造|添砖加瓦|做出|作出)/.test(s.slice(i + 1, i + 24).join(''));
  }
  // 홀로 쓴 标的(목적물·대상)는 biāodì. i는 的 자리. 目标的·车标的·达标的와 "표시한"(上标的·笔标的·我标的)은 앞말이 끝없이 많아
  // 막을 수 없으니, 명사 标的 앞에 오는 말만 연다. 문장 첫머리의 标的是·标的很은 "적은 것은"과 갈리지 않아 뺀다
  function _isObjectBiaodi(s, i) {
    if (s[i - 1] !== '标') return false;
    const left = s.slice(Math.max(0, i - 3), i - 1).join('');
    if (!isHan(s[i - 2] || '')) return /^(?:可|应|须|必须|不得|不可|不能|为|公司|资产|股|指数|证券|价值|价格|[，,、])/.test(s.slice(i + 1, i + 4).join(''));
    return /(?:的|[^尤]其|^其|[^应]该|^该|交易|保险|拍卖|投资|收购|认购|购买|并购|履行|租赁|买卖|担保|诉讼|执行|行权|期权|优质|热门|稀缺|相关|同一|特定|上市|这些|那些|多个)$/.test(left);
  }
  // 干脆利落地抽身·他利落地关上门: 利落 + 地(부사). i는 地 자리. 有利落地实施는 落地
  function _liluoDe(s, i) {
    return s[i - 1] === '落' && s[i - 2] === '利' && (has('脆净', s[i - 3] || '') || !isHan(s[i - 3] || '') || has('他她它们我你', s[i - 3]));
  }
  // 有为 뒤 i부터가 받는 대상인가
  // 목록 밖 대상(有为孩子操心)은 뒤에 "위해서 하는" 동사가 오는 꼴로 잡는다. 年轻有为·奋发有为的姿态·有为数众多·有为青年은 wéi
  function _youWeiFor(s, i) {
    if (/^(?:人民|人类|他人|国家|社会|大家|群众|百姓|子孙)/.test(s.slice(i, i + 2).join(''))) return true;
    return !has('轻发', s[i - 3] || '') && /^(?![的之数难主首止限期]|青年|政府)[^，。,.！？!?；;、：:]{1,8}?(?:做|着想|服务|操心|考虑|谋|造福|贡献|负责|请命|出力)/.test(s.slice(i, i + 12).join(''));
  }
  // 要约他·要约谁·我们要约个时间·你到底要约…는 要+约(yào yuē). 法律의 要约(yāo)는 这份要约·撤回要约·要约和承诺처럼 앞이 대명사·부사가 아니거나
  // 뒤가 收购·方·书·人 같은 말이다. i는 要 자리
  function _isYaoYue(s, i) {
    const p = s[i - 1] || '';
    const n = s[i + 2] || '';
    if (has('他她你我您咱谁个', n) || (n === '一' && has('下个次起', s[i + 3] || '')) || (n === '人' && has('吃喝看见出打聊逛', s[i + 3] || ''))) return true;
    return has('我你他她它您咱们底天也都还就又想只正先再才便须', p) && isHan(n) && !has('收期价方书函文条人后和与或及的并之是', n);
  }
  // i는 和 자리
  function _isHuoHao(s, i) {
    return s[i + 1] === '好' && /(?:(?:^|[，。,.！？!?；;])|[把将][^，。,.！？!?；;]{0,4})[面麵]粉?$/.test(s.slice(Math.max(0, i - 8), i).join('')) && (!isHan(s[i + 2] || '') || has('了后以之再就', s[i + 2]));
  }
  // X种的: "심은 사람"도 "명사+种(품종)"도 끝없이 만들어져 어느 쪽 목록도 닫히지 않는다. 심은 것이 확실한 앞말만 zhòng으로 하고
  // 나머지는 기본 읽기 zhǒng에 밑줄(_openPlant). ZHONG3_PREV는 종류가 확실해 밑줄도 안 다는 앞말
  const ZHONG3_PREV = '这那各某哪另一二两三四五六七八九十几多每同播品物杂变良绝么啥何亚犬矿语剧棉特纯万千百余些此该本个有黄黑白种机车乐弹业灭似保核混菌赐军险买卖购';
  // 种 뒤가 出·茶·작물이어도 종류·품종인 앞말(何种茶·包种茶·树种出了问题·稻种·羊种·十种·若干种). 심다로 넓힐 때 뺀다
  const PLANT_NOT_PREV = ZHONG3_PREV + '何菌树机兵火人币税鱼变育若数无曲包车书工该病稻麦羊猪牛鸡干十百六七八九新原首熟';
  const _kindBefore = (p, pp) => has(PLANT_NOT_PREV, p) || /^(?:多少|本地|杂交|基因)$/.test(pp + p); // 少种玉米·因种茶致富·山地种黄豆는 심다
  const PLANTER_END = '婆姥爷奶爸妈叔姨舅哥姐弟妹嫂婶伯居民们我你他她谁时在要想会去来能爱喜';
  function _plantedDe(s, i) {
    const p = s[i - 1] || '';
    const pp = s[i - 2] || '';
    if (!isHan(p)) return !/[0-9０-９A-Za-z\s]/.test(p); // 80种的住宿形式는 종류
    if (/(?:外来|重要)$/.test(s.slice(Math.max(0, i - 2), i).join(''))) return false;
    // 人种(인종)과 갈리게 人은 앞 글자까지 본다
    if (p === '人') return has('别別家老工穷好有个农里村的', pp);
    if (has('上里', p)) return !has('类以属', pp); // 分类上种的·属里种的
    return has(PLANTER_END, p) || (has('老小', pp) && has('王李张刘陈杨赵黄周吴徐孙胡朱高林何郭马罗', p))
      || /(?:自己|亲手|[去今前]年|时候|学生|员工|职工|外公)$/.test(s.slice(Math.max(0, i - 2), i).join('')) || p === '家';
  }
  const _openPlant = (s, i, p) => s[i] === '种' && p === 'zhong3' && s[i + 1] === '的' && isHan(s[i - 1] || '') && !has(ZHONG3_PREV, s[i - 1]);

  // 穿着(옷차림 zhuó)와 穿+着(입고 있다 zhe): 목적어가 오면 입는 동작이라, 평가하는 말이나 서술어가 올 때만 옷차림으로 본다
  const DRESS_WORD = /^(?:随意|讲究|得体|打扮|朴素|时髦|朴实|简朴|入时|大方|考究|邋遢)(?:一点|些)?(?![一-鿿])/;
  // 这双鞋穿着很舒服·新买的穿着很合身은 입어 본 느낌(zhe)
  const WEAR_FEEL = /^(?:很|太|非常|十分|比较|挺|真|不|还|也|都|特别)*(?:舒服|舒适|合身|合适|暖和|轻便|轻松|凉快|方便|热|冷|紧|松)/;
  function _dressNoun(s, i) {
    const before = s.slice(Math.max(0, i - 5), i - 1).join('');
    const rest = s.slice(i + 1, i + 9).join('');
    const end = !isHan(s[i + 1] || '');
    // 那穿着有点旧的外套的人: 这·那 뒤 정도말 + …的 + 명사는 입고 있는 옷을 꾸미는 말이다
    if (has('这那', s[i - 2] || '') && /^(?:很|太|非常|十分|比较|有点|有些|挺|真|相当|不)[^，。,.！？!?；;]*的[一-鿿]/.test(s.slice(i + 1, i + 20).join(''))) return false;
    // 对他的穿着有些意见: 对의 대상이 옷차림. 绝对·相对·对面的는 다른 말
    if (s[i - 2] === '的' && /(?:^|[^绝相应不])对(?!面的|面那|了|不起)[^，。,.！？!?；;]*$/.test(s.slice(Math.max(0, i - 12), i - 1).join(''))) return true;
    if (DRESS_WORD.test(rest)) return true;
    if (/(?:注意|讲究|在意)$/.test(before)) return end || /^(?:打扮|方面|问题)/.test(rest);
    if (/对$/.test(before)) return end || /^(?:没|很|不|也|都|比较|要求|讲究)/.test(rest);
    // 她的穿着很时髦·这身穿着: 好好的穿着(그대로 입고 있어)와 那穿着红衣服的人은 빠진다
    if (!has('的这那身', s[i - 2] || '') || /好好的$/.test(before) || WEAR_FEEL.test(rest)) return false;
    return end || /^(?:很|太|非常|十分|比较|有点|都|也|总是|一向|让|给|和|方面|问题|打扮|有[^，。]{0,4}?(?:要求|规定|讲究|限制)|的确|确实|不|挺|相当|简单)/.test(rest);
  }

  // 中了·中过 뒤의 맞는 것(화살·계략·병·당첨). 앞의 이름(徐庶中了诡计)은 구조로 알 수 없어 목적어를 먼저 본다
  const ZHONG_HIT = /^(?:了|过)(?!解|结|然|无|不起|半|去|于|程|多|度|渡|来|境|氧)(?:[A-Za-z0-9]+|[^，。,.！？!?；;了过A-Za-z0-9]){0,8}?(?:子弹|[一二两三四五六七八九十几数][枪箭刀弹拳]|圈套|埋伏|陷阱|病毒|暑|邪|毒(?!品)|风(?![险景格光貌])|计(?![划算量时])|诡计|彩[票券劵]|头彩|大奖|头奖|[一二三特]等奖|奖(?![项学牌励金品])|百万|状元|流弹)/;
  // 中了枪·中了招는 了가 있을 때만: 在碾坊中过招(겨루다)·中枪手은 다른 말
  const ZHONG_HIT_LE = /^了(?:[枪弹箭](?![手口支法击战药头])|[^，。,.！？!?；;]{0,8}?招(?![聘生待标商收]))/;
  function _zhongHit(s, i) {
    const p = s[i - 1] || '';
    if (has('之其', p)) return false;
    const after = s.slice(i + 1, i + 20).join('');
    if (ZHONG_HIT.test(after) || ZHONG_HIT_LE.test(after)) return true;
    // 목적어가 없는 这次又没中·被你说中了·三次都中了: 절이 中(了)에서 끝날 때만
    const end = /^了?[吧吗啊呀呢啦]?(?![一-鿿])/.test(after); // 被我说中了吧
    if (!end) return false;
    const before = s.slice(Math.max(0, i - 6), i).join('');
    if (/(?:没|又|雷劈)$/.test(before) || /(?:被|让|给)[^，。,.]{0,3}说$/.test(before)) return true;
    return s[i + 1] === '了' && /(?:都|也|就|还)$/.test(before);
  }

  // 这行 뒤가 업종 이야기면 háng. 这行不好(안 된다)·这行很好는 업종인지 못 정해 받지 않는다
  const TRADE_AFTER = /^(?:(?:真|很|太|最|更|也|都)?(?:不好|不太好|好|难|不容易|容易|不易)(?:干|做|混|入|学)|越来越|竞争|门槛|前途|没(?:有)?前途|有前途|赚钱|挣钱|不赚钱|不挣钱|需要|靠|讲究|最讲|规矩|水(?:很|太)?深|饭(?!店|馆|菜))/;
  const TRADE_VERB_BEFORE = /(?:从事|进入|踏入|踏进|喜欢|热爱|爱上了?|离开了?|选择了?|退出了?|熟悉|了解|精通|[进入选转干做]了|留在了?)$/;
  // 이 뒤 글자는 行이 다른 말의 일부(行动·行为·行人)이거나 "되다"(行吗)다
  const TRADE_NOT_NEXT = '动礼李走为驶人进程政星径车贿刺军凶吗吧啊呀么嘛呢了';
  const TRADE_NOT_OK = /^不(?:行|通|可|得|好|(?![一-鿿]))/;

  // 这行·那行·哪行: 업계(háng)와 "이러면 된다"(xíng)가 겹쳐, 앞말(干·对·在·们·是·从事)이나 뒤의 的·里·업종 이야기가 있을 때만
  function _tradeHang(s, i) {
    if (!has('这那哪', s[i - 1] || '')) return false;
    const n = s[i + 1] || '';
    if ((n === '的' && s[i + 2] !== '话') || n === '里') return true;
    const before = s.slice(Math.max(0, i - 3), i - 1).join('');
    // 在这行待久了·干这行久了. 在这行礼·这行走不通은 뒤 글자가 다르다
    if (/^(?:待(?:久|了|着|过|得)|混(?:久|了|过|得)|久了)/.test(s.slice(i + 1, i + 3).join(''))) return true;
    const after = s.slice(i + 1, i + 8).join('');
    // 那行，·那行需要的话의 那行은 "그럼 좋아"라 앞에 말이 이어질 때만
    if ((s[i - 1] !== '那' || isHan(s[i - 2] || '')) && TRADE_AFTER.test(after)) return true;
    // 这行得有耐心: 行得 뒤에 올 보어는 通뿐이라, 다른 말이 오면 行은 업종이고 得는 děi다
    if (s[i - 1] === '这' && n === '得' && isHan(s[i + 2] || '') && !has('通了到很多', s[i + 2])) return true;
    // 这样做这行吗(이러면 되나)은 뒤의 묻는 말로 거른다
    const open = !has(TRADE_NOT_NEXT, n) && !TRADE_NOT_OK.test(after);
    if (/[干做入]$/.test(before) && open) return true;
    if (/(?:们|咱)$/.test(before) && isHan(n) && open && !/^得[通了到]/.test(after)) return true;
    if (/(?:干|从事)$/.test(before) && n === '了' && !isHan(s[i + 2] || '')) return true; // 早就不干那行了
    if (!isHan(n) && TRADE_VERB_BEFORE.test(s.slice(Math.max(0, i - 5), i - 1).join(''))) return true;
    if (/(?:干|在|对|们|是)$/.test(before) && (has('很干', n) || (n === '多' && s[i + 2] === '久'))) return true;
    return /(?:干|在|对)$/.test(before) && !isHan(n);
  }

  function _surnameCall(s, i) {
    const p = s[i - 1] || '';
    if (p === '姓' && !isHan(s[i + 1] || '')) return true; // 他姓单
    return (!isHan(p) || has('的是叫姓和与跟找请见', p)) && ['先生', '老师', '女士', '小姐', '教授', '博士', '大妈', '大爷', '大叔', '大婶'].indexOf(s[i + 1] + (s[i + 2] || '')) >= 0;
  }

  // 이합사(照相·理发) 사이에 了·个·张이 끼어 단어로 못 묶인 꼴: 照张相·照了个相·理个发·理了发. 앞 글자가 了·个·张이고 그 앞이 동사 v일 때
  function _splitVO(s, i, v) {
    const p = s[i - 1] || '';
    const pp = s[i - 2] || '';
    if (has('个张', p)) return pp === v || (pp === '了' && s[i - 3] === v);
    return p === '了' && pp === v;
  }

  // 逃得了吗·算得了什么·走得了走不了처럼 동사 + 得了가 절 끝·의문·반복으로 닫히는 가능보어(liǎo). 앞이 대명사·부사면 他得了·你得了吧의 "걸리다 得"이고,
  // 获得·记得처럼 "X得"가 단어면 그 得는 동사에 붙은 것이라 가능보어가 아니다.
  function _vDeLiao(s, i) {
    const v = s[i - 2] || '', n = s[i + 1] || '';
    if (v === '甩' && n === '锅') return true; // 甩得了锅의 了는 liǎo
    if (!isHan(v) || has('我你他她它们谁也就都还已又才这那您咱', v)) return false;
    if ((_words && _words.has(v + '得')) || (_loadWordSet() && _wordCost.has(v + '得'))) return false;
    if (!isHan(n) || has('吗吧呢啊么', n) || (n === '什' && s[i + 2] === '么') || (n === v && s[i + 2] === '不')) return true;
    // 没救得了她·不用火柴就生得了火: 같은 절 앞쪽에 부정·능력 표지가 있으면 목적어가 이어져도 가능보어다(他得了感冒의 "걸리다"는 이런 표지 없이 쓰인다)
    for (let k = i - 3; k >= 0 && k >= i - 6 && isHan(s[k]); k--) if (has('没不能', s[k]) && !(s[k] === '能' && s[k - 1] === '可')) return true;
    return false;
  }

  // 糕点铺在北京·杂货铺开张의 铺는 가게. 뒤의 在·开만 보면 펴다(pū)와 같아서 가게 이름으로만 쓰는 두 글자 앞말을 따로 둔다(肉·书·面은 把肉铺在锅底처럼 겹친다)
  // 分子를 사람(fènzǐ)으로 읽는 앞말. 그 밖의 홀로 선 分子는 분자(fēnzǐ)
  const FENZI_MEMBER_BEFORE = /(?:知识|坚定|犯罪|恐怖|极端|不法|积极|腐败|腐化|嫌疑|异己|革命|主义|左翼|右翼|左派|右派|[独派]|独立|先进|进步|落后|顽固|首要|骨干|中坚|精英|优秀|勇敢|狂热|激进|过激|暴力|违法|反动|敌对|危险|可疑|动摇|不满|异见|异议|乱港|滋事|分裂|反共|反华|反日|反党|反中|亲政府|黑社会|抵抗|流氓|诈骗|投机|贩毒|奸细|间谍|恶势力|黑恶|上层|阶级|赤色|四类|民权|人权|权益|维权|活动|共产|民主|卫军|法西斯|坏)[」”’"]?$/;
  const SHOP_BEFORE_PU = /^(?:糕点|点心|早点|杂货|包子|烧饼|裁缝)$/;

  // 得心脏病·得了老年痴呆症·得上艾滋病: 得(了·过·上) 바로 뒤가 병 이름이면 "걸리다" dé. 병 이름은 목록 대신 끝 글자(病·症·癌·炎)로 잡되,
  // 앞에 붙는 말에 동사·기능어 글자가 있으면 병 이름이 아니다(得看病·得治病·得预防癌症은 děi). 病人·病情·症状처럼 병이 아닌 말로 이어지면 뺀다.
  const ILL_AFTER = /^(?:了|过|上)?(?:(?![看治防查抗消问养探医护请陪装怕犯生发的这那个种场次一什么很太都就也不没要会能先再把被给为对向跟和与或在是有无来去到出让使令因由从于说想做打吃住控灭除救诊排送接离告知讲解处预应减避免改缓根测验关照顾忍受提着得者人样些点其各每某此该及并而但则还才已将了过上像如似比好])[一-鿿]){0,6}?(?:病|症|癌|炎)(?![人房例毒床历情因菌区虫状患院理变逝故倒愈痛根号程假友态恹怏结细热黄症])(?![了都又快就要也差点]{0,4}(?:发作|复发|犯))/;
  // 感冒·流感은 병 끝 글자가 아니라 따로. 闹得流感肆虐처럼 병이 主语인 보어는 뒤 동사로 뺀다
  const ILL_COLD = /^(?:了|过|上)?(?:重?感冒|流感)(?![药藥]|疫苗|扩散|肆虐|蔓延|爆发|流行|传播)/;
  // 앞이 이 글자면 累得胃病·吓得病了(정도 보어), 治得了癌症·比得上(가능 보어)이거나 觉得·显得·使得 같은 단어다
  const ILL_NOT_PREV = '气吓累急疼忙冻热愁激怒笑哭饿惊苦弄搞闹熬瘦觉记显值舍懂免晓认省难使懒乐落变治医看防比赶跟称算';

  // 三行代码·100 行代码의 行(줄). 앞이 수일 때만 — 银行代码·央行代码(은행 코드)와 갈린다
  function _codeLine(p, n, pp, s, i) {
    return n === '代' && s[i + 2] === '码' && has('一二两三四五六七八九十百千万亿几数多0123456789０１２３４５６７８９', /\s/.test(p) ? pp : p);
  }

  // 一行深深的脚印·一行小小的字·一行代码의 行(줄). 代表团一行留下的足迹(xíng)가 있어 뒤 말은 겹침 수식어나 정해 둔 말만 받는다
  const HANG_AFTER_ONE = /^(?:(?:([一-鿿])\1的)(?:脚印|字|诗|泪)|(?:脚印|小字|大字|热泪|清泪|代码|补全|注释|脚本))/;

  // 收费标准为每小时五元·价格为每片7到11美元(~이다): 每+단위+금액으로 절이 끝날 때만. 为每个公民花费了11美元(wèi)처럼 단위와 금액 사이에 다른 말이 있으면 아니다
  const WEI_PER_PRICE = /^每(?:人次|小时|人|次|天|日|月|年|张|晚|片|件|个|克|公斤|吨|平方米|立方米)(?:约|約)?[0-9０-９零一二三四五六七八九十百千万两.到至\-—~～]+(?:元|美元|欧元|港元|日元)(?=[，。；！？,.;!?）)]|$)/;

  // 这事得问问他·出门得带伞·明天得早起·可能得花·开车的人得遵守: 명사구·때·추측을 나타내는 말 뒤의 "해야 한다" děi. 일 뒤의 得는 보어(工作得很好·这事办得漂亮)와 꼴이 같아
  // 앞말과 뒤따르는 동사를 둘 다 정해 둔 것만 받는다. 得到·得出·得分·得很은 뒤 목록에 없어 걸리지 않는다.
  const DEI_NOUN_BEFORE = /(?:[这那](?:件|个)?事(?:儿|情)?|这病|出门|今天|明天|后天|今晚|周末|下周|[这那](?:几|两)天|[这那]段时间|以后|现在|到时候|每天|一天|的人|可能|通常|主要|但是?|大概|估计|恐怕|至少|起码|手续|(?:^|[^逼认纯天较当太很])真)$/;
  const DEI_NOUN_AFTER = /^(?:跟|和(?!平|谐|气|睦)|同(?!意|时|样|学|事|龄|行)|向(?!往|来|上|前|下)|与(?!其)|好好|先(?!进|机)|赶紧|赶快|马上|立刻|提前|尽快|重新|亲自|注意|小心|带(?!来)|花(?!园)|早(?=起|点|些|去|走|回|睡)|多(?=穿|带|喝|加|注意|准备)|加班|考虑|想想|商量|解决|处理|问(?!题|世)|靠|戴|穿|排队|走|去(?!年)|回(?!报|复|应|馈|信|扣|礼|收|避)|治(?!理)|吃(?!惊)|办(?!法)|遵守)/;
  // 从这儿到机场得一个小时: 곳까지 걸리는 시간. 到 뒤가 곳 이름으로 끝나지 않으면 跑到家累得一小时说不出话 같은 보어가 걸린다
  const DEI_TO_PLACE = /到[一-鿿]{0,3}(?:场|站|校|司|家|院|市|城|店|馆|那儿|这儿|那里|这里)$/;
  const DEI_DURATION = /^[0-9０-９一二两三四五六七八九十几半]+个?(?:小时|分钟|钟头)/;

  // 开车的人得遵守规则·这个数字得再核对·出国之前得办签证: 띄어쓰기 단어의 품사로 "명사·대명사 주어 + 得 + 동사구"를 가려 děi로 읽는다.
  // 한 글자 명사는 jieba가 学·飞·画 같은 동사를 n으로 붙인 것이 많아 대명사만 받는다. 뒤가 정도·보어 쪽(很真更…)·방향·결과 보어·같은 절의 被比把면 de(보어)다.
  const DEI_ADV_WORDS = ['先', '再', '马上', '赶紧', '赶快', '立刻', '好好', '多', '早点', '按时', '提前', '亲自', '尽快', '重新'];
  const DEI_COMPL_WORDS = ['出来', '起来', '下去', '过来', '过去', '住', '着', '了', '到', '过'];
  function _deiAfterSubject(s, i) {
    if (!_loadWordSet() || _wordPos.size === 0) return false;
    const pw = _segAt(s, i - 1);
    if (pw[1] !== i) return false;
    const prev = s.slice(pw[0], pw[1]).join('');
    const pp = _wordPos.get(prev);
    if (!(pp === 'n' || pp === 'r') || (prev.length < 2 && !has('我你他她它这那谁', prev))) return false;
    const nw = _segAt(s, i + 1);
    if (nw[0] !== i + 1) return false;
    const next = s.slice(nw[0], nw[1]).join('');
    const np = _wordPos.get(next);
    if (!(np === 'v' || np === 'p' || DEI_ADV_WORDS.indexOf(next) >= 0)) return false;
    if (has('很真非常更太极最挺比越不都就像如同能会要可以够得', next[0]) || DEI_COMPL_WORDS.indexOf(next) >= 0) return false;
    for (let k = i - 1; k >= 0 && k >= i - 6; k--) if (has('被比把', s[k])) return false;
    return true;
  }

  // 这份工作得干到明年·这活得干完·我们这行得有耐心: 지시어 + 양사가 붙은 工作·活은 동사가 아니라 주어라 뒤의 得가 보어일 수 없다.
  // 他工作得有些累·这几年他工作得顺心·这孩子生活得…는 양사가 없어 걸리지 않는다. 种 + 活은 这种活得长的动物(살다) 때문에 뺀다. 양사에 个·次는 넣지 않는다(这个人工作得·这次工作得很顺利)
  const DEI_JOB_BEFORE = /(?:[这那每哪](?:一)?(?:(?:份|项|种|件|门|批|堂|趟)(?:工作|任务|货|课|书)|(?:份|件|批|趟)活)|(?:^|[^一-鿿]|[他她你我们])[这那]活)$/;
  const DEI_JOB_NOT_NEXT = '到了以益来力心奖分名罪知出失当体主票很不真太';
  function _deiAfterJob(s, i) {
    const n = s[i + 1] || '';
    if (!isHan(n)) return false;
    if (s[i - 1] === '行') return n !== '通' && !has(DEI_JOB_NOT_NEXT, n) && _tradeHang(s, i - 1);
    if (DEI_JOB_BEFORE.test(s.slice(Math.max(0, i - 6), i).join(''))) return !has(DEI_JOB_NOT_NEXT, n);
    // 你的工作得有挑战性: 的 뒤 工作은 명사. 的를 地처럼 쓴 글이 있어 뒤가 有·해야 할 동작일 때만
    return /的工作$/.test(s.slice(Math.max(0, i - 3), i).join('')) && /^(?:有(?!声|滋|模|条|些|点)|做|干|找|换|交|等|先|完成|继续)/.test(s.slice(i + 1, i + 4).join(''));
  }

  // 表现得出色·高得出奇: 得出 뒤가 정도·평가 보어. 出色彩·出奇怪的结论은 뒤 글자로 뺀다
  function _deComplOut(s, i) {
    const t = s.slice(i + 1, i + 6).join('');
    return /^出(?:色(?![彩差泽谱素调相块])|众|人意料|乎意料|神入化|奇(?=[地的]|[^一-鿿]|$))/.test(t) && isHan(s[i - 1] || '') && !has('我你他她它们谁也就都还已又才能可会要没不别未从中以', s[i - 1]);
  }

  // 数一遍·数一下·数一次(세다 shǔ). 人数一下子·总数一次性·指数一下跌처럼 数가 앞 글자와 명사(X数)를 이루거나 一下子(갑자기)·一次性이면 명사 shù
  // 最著名的要数西湖(꼽다)는 shǔ. 앞은 需要·主要처럼 단어 끝의 要를, 뒤는 "몇"으로 읽는 단위(要数天·要数百万元)와 수학·기술 말(数控·数码)을 뺀다.
  // 단위로 시작하는 이름(要数百度·要数月饼)도 있어 글자가 아니라 띄어쓰기로 나눈 낱말을 본다. 千岛湖·周杰伦처럼 단위 글자가 따로 떨어지면 몇인지 이름인지 몰라 그대로 둔다
  const SHU_UNIT = /^(?:[十百千万亿兆年月日天周夜秒分时刻代度次回趟遍番下声步口笔件个位名人家户国州省市县区镇村校地处条项枚颗粒根支枝把张片块幅册本篇章节首句页行段届期轮场局盘枪拳刀炮发起宗桩例种类样款层座栋幢间所艘辆架台部套双对副组群批队排列串堆杯瓶碗盆箱袋桶吨斤克米尺寸丈里亩顷元角倍成重道扇尊门则封份股束朵棵株头匹只条罪]|[十百千万亿]+[个名位年月天元块人只条家次吨米种本张]?|小时|分钟|秒钟|星期|礼拜|世纪|年代|季度|公里|英里|海里|公斤|千克|公顷|英尺|平方|立方|光年|微秒|毫秒|加仑|英寸|昼夜)$/;
  function _shuTop(s, i) {
    if (s[i - 1] !== '要' || has('需重主必只首次摘纪简扼险紧机', s[i - 2] || '') || !_loadWordSet()) return false;
    const n = s[i + 1] || '';
    if (n === '' || has('理控码论模轴独表值列据字学量目额', n)) return false;
    return !isHan(n) || !SHU_UNIT.test(s.slice(i + 1, _segAt(s, i + 1)[1]).join(''));
  }
  function _countOnce(s, i, p) {
    const m = s[i + 2] || '', after = s[i + 3] || '';
    if (!has('遍下次', m) || (m === '下' && after === '子') || (m === '次' && after === '性')) return false;
    if (has('人次岁个点分总多少无倍指函系参变', p)) return false;
    return !(isHan(p) && _loadWordSet() && (_wordCost.has(p + '数') || _words.has(p + '数')));
  }

  // 一班长达13小时·集团长达20多年·将会长达9个月: X长(직함) + 达 + 숫자는 X + 长达(길이가 ~에 이르다)다. 앞이 직책을 맡는 동사(担任团长达10年)면 직함 그대로.
  // 숫자가 안 이어지는 家长达成·部长达成妥协는 건드리지 않는다
  const BOSS_VERB_PREV = '任当为做是担兼副誉总卸届原前现老新历连续长';
  const _bossLongDa = (s, i) => {
    const p = has('了过着', s[i - 1] || '') ? s[i - 2] : s[i - 1]; // 当了班长达三年: 了가 끼어도 직책 동사로 본다
    return s[i + 2] === '达' && /^[0-9０-９一二三四五六七八九十百千万几数多]/.test(s[i + 3] || '') && isHan(p || '') && !has(BOSS_VERB_PREV, p);
  };
  ['会长', '班长', '团长', '校长', '部长', '队长', '组长'].forEach((w) => {
    const old = WORD_BLOCK[w];
    WORD_BLOCK[w] = old ? (s, i) => old(s, i) || _bossLongDa(s, i) : _bossLongDa;
  });
  // 규칙 표: 위에서 아래로 보다가 처음 맞는 줄의 read를 쓴다(순서가 곧 우선순위).
  // read가 null이면 "기본 읽기로 두고 끝" — rest도 부르지 않는다. rest는 맞는 줄이 하나도 없을 때만 부르는, 아직 안 옮긴 옛 함수다.
  // 음역 이름의 塞는 sài: 가운뎃점에 붙거나 앞뒤가 음역에 쓰는 글자인 자리. 塞班은 사전 단어(sāi)
  // 塞西瓜·塞特产·塞维生素는 뒤가 두 글자 넘는 낱말이라, 多塞一点·太多塞不下는 뒤가 보어·수량이라 동사(sāi)다
  const SAI_NAME_NEXT = '尔西法萨尼斯普维提纳洛缪巴万特佛拉缇奥席琉伦勒弗诺隆利格丽莱蒂浦内罗瓦';
  const SAI_NAME_PREV = '巴梅玛莫多奥登库约罗鲁美克弗卡基马萨';
  const SAI_VERB_NEXT = '不了着过到给进出入下上满住回得一两二三四五六七八九十几半点些个在把张只件东钱';
  const SAI_THING = new Set('西瓜 西红 西装 西药 西服 内衣 内裤 内容 普通 特产 特别 维生 利是 利息 拉圾 万元 万块 巴掌 尼龙 格子 奥利 提包 罗汉'.split(' '));
  const _saiName = (s, i) => {
    const p = s[i - 1] || '', n = s[i + 1] || '';
    if (p === '·' || n === '·') return true;
    if (has('在把往里进地硬别再给要想能可被了偷乱', p) || has(SAI_VERB_NEXT, n) || SAI_THING.has(n + (s[i + 2] || ''))) return false;
    return has(SAI_NAME_NEXT, n) || has(SAI_NAME_PREV, p);
  };
  // 직함·호칭의 끝 글자 长 — 단어 목록에 없는 직함을 "절 끝 명사+长"(길다) 판정이 가져가지 않게
  const TITLE_LONG = new Set(('理事 干事 领事 参事 幕僚 教育 财务 事务 乘务 警务 列车 车间 水手 裁判 审判 技术 营运 运营 联盟 工段 甲板 士官 军士 书记 记官 官房 轮机 典狱 监狱 寝室 年级 街道 总务 教务 庶务 护士 检察 厨师').split(' '));
  // 같은 글자로 끝나는 물건(舞台长·手机长·国旗长·战舰长)과 비교(操场比体育馆长)는 길다는 말이라 뺀다
  const TITLE_THING = { '台': '舞平柜站讲阳月灶窗露看吧', '机': '飞手相耳主', '舰': '军战', '旗': '国红彩锦', '系': '关联体', '室': '教', '课': '上下', '排': '一并', '次': '层' };
  const _isTitle = (pp, p, s, i) => (TITLE_LONG.has(pp + p) || (has('园馆舰警酋族探旅课排盟旗机台兄财防次系舍室', p) && !has(TITLE_THING[p] || '', pp)))
    && !/(?:^|[^相对]|绝对)比(?!利时|赛|特币|如|较|例|分(?!馆)|基尼|亚迪)[^，。；：！？,.;:!?]{1,8}$/.test(s.slice(Math.max(0, i - 9), i).join(''));
  // 一场战争·这场突如其来的疫情·那场革命: 场 뒤에 세는 대상이 떨어져 있어도 찾는다. 사전에서 cháng은 일이 시작해 끝나는 경과(一场硬仗·一场大战), chǎng은 문예·체육 활동이다.
  // 辩论·讨论·较量·对抗·集会·官司·悲剧처럼 행사로도 경과로도 볼 수 있는 말은 근거가 갈려 넣지 않고 기본 chǎng에 둔다
  const CHANG_EVENT = new RegExp('世界大战|[内冷抗]战(?!略|术)|战[争役斗疫]|(?:阻击|攻坚|持久|人民|歼灭|游击|保卫|贸易)战|[硬恶]仗|^仗|^病(?!毒)|[重急]病|慢性病|心脏病|天灾|之灾|横祸|战乱|海战|战[“「"]疫|[防抗]疫(?:大|之)?战|疫[情症]|[瘟鼠]疫|流行病|传染病|大流行|流感(?!针|疫苗)|疾病|肺炎|[水火旱洪]灾|灾[难害祸荒]|危机|浩劫|劫难|地震|海啸|雪崩|洪水|山火|大火|饥荒|干旱|[飓台]风|暴[风雨雪]|风暴|沙尘暴'
    + '|车祸|[空矿海]难|事故|爆炸|意外(?!之|收获|惊喜|地|的(?!经过|起因|原因|后果|真相|发生|受害|幸存))|革命|[变改]革|政变|兵变|起义|叛乱|[暴骚动内]乱|[暴骚]动|动荡|恐慌|衰退|运动(?![会员赛量场鞋服装型队器衫]|项目|比赛)|冲突|斗争|争[论执吵端斗]|论战|纠纷|风波|误[会解]|搏斗|斗殴|袭击|[屠谋]杀|骗局|阴谋|[噩恶]梦|恋[爱情]', 'g');
  const CHANG_SHOW = '比赛|球赛|联赛|决赛|竞赛|赛事|电影|影片|演出|表演|演唱|音乐会|晚会|舞会|话剧|戏|(?:^|[^优])秀|展览|[画书影车特]展|直播|演讲|演说|讲座|会议|发布会|报告会|研讨会|座谈会?|辩论|考试|测试|婚礼|仪式|典礼|活动|演[习练]';
  // 那场投票中…改革后·一场视觉之旅…冲突: 사건 말보다 먼저 나온 이 말이 세는 대상이다
  const CHANG_SHOW_IN = new RegExp(CHANG_SHOW + '|之旅|旅[行程]|投票|选举|交易|诉讼|官司|讨论|谈话|对话|服务');
  // 战争电影·灾难片·疫情防控新闻发布会: 앞말이 꾸밀 뿐 세는 대상은 뒤의 행사다
  const CHANG_SHOW_TAIL = new RegExp('^(?:[片剧]|[^的\\s让使在是了被中后时期]{0,6}?(?:' + CHANG_SHOW + '))');
  function _eventChang(s, i) {
    if (!/[一二两三四五六七八九十百千几数每这那此该首另\d]场?$/.test(s.slice(Math.max(0, i - 2), i).join(''))) return undefined;
    const clause = /^(?:\d\.\d|[^，。！？；：,.!?;:])*/.exec(s.slice(i + 1, i + 26).join(''))[0];
    if (/^(?:地(?!震)|内(?![战乱部])|外(?![交国部来])|里(?!氏)|[馆所合景面次均上])/.test(clause)) return undefined;
    CHANG_EVENT.lastIndex = 0;
    for (let m = CHANG_EVENT.exec(clause); m; m = CHANG_EVENT.exec(clause)) {
      const before = clause.slice(0, m.index);
      if (CHANG_SHOW_IN.test(before)) return undefined;
      if (/(?:关于|有关|针对|围绕|以|纪念|庆祝|讲述|反映)[^的]*$/.test(before)) continue; // 关于战争的演讲: 전치사구 안의 말은 세는 대상이 아니다
      if (/(?:体育|头脑|竞技|极限|水上|户外|冠军|榜首)$/.test(before)) continue;
      return CHANG_SHOW_TAIL.test(clause.slice(m.index + m[0].length)) ? 'chang3' : 'chang2';
    }
    return undefined;
  }

  const _fromTable = (rows, rest) => {
    const rule = (p, n, pp, s, i) => {
      const row = rows.find((r) => r.when(p, n, pp, s, i));
      if (!row) return rest ? rest(p, n, pp, s, i) : undefined;
      if (row.onHit) row.onHit(p, n, pp, s, i);
      return row.read || undefined;
    };
    rule.rows = rows; // 점검 도구가 줄마다 걸린 횟수를 셀 때 쓴다
    rule.rest = rest;
    return rule;
  };

  // 转一转·转了转·转转(한 바퀴 돌아보다·빙 돌리다)는 zhuàn. 转一转身(방향 바꾸기)·周转转为처럼 앞뒤 단어의 转이 맞닿은 꼴은 zhuǎn
  const _zhuanRepeat = (p, n, pp, s, i) => {
    const a = n === '转' ? i : (n === '一' || n === '了') && s[i + 2] === '转' ? i : p === '转' ? i - 1 : (p === '一' || p === '了') && pp === '转' ? i - 2 : -1;
    if (a < 0) return false;
    const b = s[a + 1] === '转' ? a + 1 : a + 2;
    return !has('周扭运好反中旋回流逆倒移辗', s[a - 1] || '') && !has('身头脸向为变型移让化成入给账帐校车机', s[b + 1] || '');
  };
  const ZHUAN_ROWS = [
    { id: '转一转·转转', read: 'zhuan4', when: _zhuanRepeat },
    // 乱转着·转着转着
    { id: '乱转着·转着转着', read: 'zhuan4', when: (p, n, pp, s, i) => (n === '着' && (p === '乱' || s[i + 2] === '转')) || (p === '着' && pp === '转') },
    // 转一圈·转了两圈·转个圈. 周转一圈처럼 앞 낱말의 转은 뺀다
    { id: '转N圈', read: 'zhuan4', when: (p, n, pp, s, i) => !has('周旋运扭翻反逆倒移回公', p) && /^[了过上]?(?:好几|[一两二三四五六七八九十半几整]{0,3})个?[大整]?圈(?![子外内里])/.test(s.slice(i + 1, i + 8).join('')) },
    // 打转儿
    { id: '转圈·转悠·转儿·团团转·转来转去', read: 'zhuan4', when: (p, n, pp, s, i) => has('圈悠儿', n) || (p === '团' && pp === '团') || (n === '来' && s[i + 2] === '转') },
    // 打着转，·打了个转(맴돌다): 사이에 말이 끼면 打转 단어에 안 걸린다. 打着转型…旗号(zhuǎn)가 있어 뒤가 끝·儿·的일 때만
    { id: '打(着)转', read: 'zhuan4', when: (p, n, pp, s, i) => /打[着了]?[一几]?个?$/.test(s.slice(Math.max(0, i - 4), i).join('')) && (!isHan(n) || n === '儿' || n === '的') },
    // 嗡嗡地转，
    { id: '…地转', read: 'zhuan4', when: (p, n) => p === '地' && !isHan(n) },
    // 车轮还在转·风扇一直在转·轮子不转了(돌아가고 있다): 같은 절에 도는 물건이 있고 转에서 절이 끝날 때만. 机器左转还是右转·机器好转처럼 앞이 방향·합성어 글자면 zhuǎn 그대로
    { id: '도는 물건+在·不转', read: 'zhuan4', when: (p, n, pp, s, i) => has('在不没停还又再才都', p) && (!isHan(n) || has('吗吧呢啊', n) || (n === '了' && !isHan(s[i + 2] || ''))) && /(?:硬盘|光盘|磁盘|唱片|指针|车轮|轮子|轮胎|风扇|电扇|风车|水车|洗衣机|机器|机床|马达|电机|齿轮|陀螺|螺旋桨|扇叶|滚筒|飞轮|摩天轮)/.test(s.slice(Math.max(0, i - 10), i).join('').split(/[，。！？；、,.!?;]/).pop()) },
    // 风车转得很快·脑子转得快. 话题转得太突然·转得很顺利·转得过来는 zhuǎn(바뀌다·옮기다)이라 得 바로 뒤(또는 很·太·飞·更 같은 정도 부사 하나 뒤)가 快·慢일 때만 zhuàn
    { id: '转得快·慢', read: 'zhuan4', when: (p, n, pp, s, i) => n === '得' && (has('快慢', s[i + 2] || '') || (has('很太真挺飞更', s[i + 2] || '') && has('快慢', s[i + 3] || ''))) },
    // 脑子转不过来. 转不过弯来는 "방향을 바꾸다" 쪽으로도 읽혀 건드리지 않는다
    { id: '脑子转不过来', read: 'zhuan4', when: (p, n, pp, s, i) => /^脑[子筋]$/.test(pp + p) && s.slice(i + 1, i + 4).join('') === '不过来' },
    // 绕着太阳转·围着他转 (环绕地球运转은 zhuǎn)
    { id: '绕着·围着…转', read: 'zhuan4', when: (p, n, pp, s, i) => { if (isHan(n)) return false; for (let j = i - 1; j >= 0 && j >= i - 8 && isHan(s[j]); j--) if (has('绕繞围圍', s[j]) && s[j + 1] === '着') return true; return false; } },
  ];

  // 심다(zhòng): 작물 이름은 끝이 없어 목록으로 못 막으므로 앞말·장소·목적어의 꼴로 본다.
  // 种이 앞말의 끝(变种·军种·树种)이면 어느 단서도 믿을 수 없어 먼저 뺀다. 띄어쓰기 분할은 이런 말을 자주 떼어 놓아 앞 글자와 "이 두 개의 X种" 꼴로도 본다
  const PLANT_KIND_BEFORE = /(?:多少|本地|杂交|基因|入侵|其他|其它|外来|重要|若干|特定|所有|优势|野生|化石|联合|[0-9０-９]\s*|[旧老好优是国属换])$|(?:[个些类]|不同|各|主要|常见)[^，。；！？ 年月天村家乡镇县市省厂]$/;
  const PLANT_NOT_NEXT = '类族子群种属姓质系株籽业名差的性间与企源薯';
  // 부수순으로 놓인 유니코드 한자 구간(木 瓜 禾 竹 米 艹 豆 韭 麦 麻): 처음 보는 작물도 글자 모양으로 알아본다
  const PLANT_RAD = /[\u6728-\u6b1f\u74dc-\u74e4\u79be-\u7cf7\u8279-\u864c\u8c46-\u8c54\u97ed-\u97f2\u9ea5-\u9ebf]/;
  // 같은 부수라도 식물이 아닌 말(结构·标准·节目·药品)에 쓰이는 글자
  const PLANT_RAD_NOT = '机构模样极根本权标条村未末术杀杂束杯板析枪某查校核格案档梦械检概横次求英著艺节莫荣获营落董蒙蓝薄若苦范茫荒藏蕴蔽萎蔑科秘种租程积移稀税稳称私秀秩笑第等答策筹管算简签箱篇符类粉粗精糊糟粒楼楚桥染柔架植标朴杰权来东朱札枢枚柱柄桌栏桶梁梯棍棒椅榜槽药菌华蒸萌葬苏茨荷莱芬菲萨葛薪薇虐秒稍稿穆穷秦秉移棋棚棺楷榨檐材笔籍秋柜笼朵柴杆框笛筋蓄筒箭杖筑芒梭枕篷笠梢秽粹稣栓橱槛橇筝莽糖糕粪栽麽么麾';
  const PLANT_HEAD = '树菜花草瓜果豆薯麦稻棉茶竹菇参椒药梅桃梨杏李桑麻葱蒜姜蕉莓粮米笋芋木';
  const _plantRad = (c) => PLANT_RAD.test(c) && !has(PLANT_RAD_NOT, c);
  // 种猪·种鸡(씨가축). 马铃薯·鸡冠花·猪笼草처럼 짐승 글자로 시작하는 식물은 뒤에 식물 글자가 있다
  const _breedStock = (after) => /^(?:[猪鸡鸭鹅牛羊马兔鸽驴犬狗禽畜蛋鱼虾蟹]|[公母][猪鸡鸭鹅牛羊马兔鸽犬狗])/.test(after) && !Array.from(after.slice(1, 4)).some(_plantRad) && !/^(?:马蹄|牛膝|牛至|羊角蜜)/.test(after);
  // X种이라는 명사를 만들지 못하는 말
  const PLANT_FUNC = /(?:只|不|皆|就|先|再|还|也|都|可以|可|能|能够|敢|肯|决定|打算|计划|准备|开始|继续|坚持|喜欢|适合|学习|负责|重新|亲自|亲手|一起|大量|到处|偷偷|忙着|专门|仍然|又|常|曾|曾经|以前|从前|过去|自己|他们|她们|我们|你们|咱们|人们|大家|我|你|她|靠|因|帮|替|教|让|请|所|地|不用|不必|不得不|别人|有人)$/;
  function _zhongPlant(s, i) {
    if (!_loadWordSet()) return false;
    const sp = _segAt(s, i);
    const before = s.slice(Math.max(0, i - 14), i).join(''), after = s.slice(i + 1, i + 10).join('');
    const p = s[i - 1] || '', n = s[i + 1] || '';
    if (sp[1] - sp[0] > 1) return false;
    if (has(PLANT_NOT_NEXT, n) || _breedStock(after)) return false;
    if (p === '改') return isHan(n);
    if (has(PLANT_NOT_PREV, p) || PLANT_KIND_BEFORE.test(before)) return false;
    // 种上爬山虎. 种上市·种上升은 上이 뒷말에 붙는다
    if (n === '上' && isHan(s[i + 2] || '') && !has('述市百千面游升下层来报网场台海级涨的万', s[i + 2])) return true;
    // 患了种什么病은 종류
    if (/^什么/.test(after)) return p !== '了';
    // 里面种有桃树. 有争议·有效 같은 말은 뺀다
    if (n === '有' && !has('机', s[i + 2] || '')) return /[里面上下前后边旁中内园都皆]$/.test(before) && !/其中$/.test(before) && !has('争关效限害利用所可没待别着', s[i + 2] || '');
    const word = (sg) => s.slice(sg[0], sg[1]).join('');
    const prev = i > 0 && isHan(p) ? word(_segAt(s, i - 1)) : '';
    if (!isHan(n)) return /(?:不敢|不能|可以|继续|自己|再|来|不停地|开始|决定|想|也|都)$/.test(before) && /^\s*(?:[，。；！？,.;!?]|$)/.test(after);
    if (PLANT_FUNC.test(before)) return true;
    const obj = word(_segAt(s, i + 1)), objPos = _wordPos.get(obj) || '';
    // 在市中心种…: 바로 앞이 두 글자 이상 명사나 방위 글자. 在…白种男性처럼 한 글자가 끼면 X种이다
    if (/在[^，。；！？、,. ]{1,9}$/.test(before) && !has('vad', objPos || '-')
      && (has('上里中内外前后旁边下间', p) || (prev.length > 1 && has('n', _wordPos.get(prev) || 'n')))) return true;
    // 无翼种猪笼草亚属: 식물속 이름 앞의 种은 분류의 종
    if (!prev || objPos === 'v' || /^[^，。；！？、,. ]{1,6}属(?!于)/.test(after)) return false;
    const head = (after.match(/^[㐀-鿿]{1,3}/) || [''])[0], name = obj.length > 1 ? obj : head.slice(0, 2);
    return /^中?药材/.test(after) || _plantRad(name.slice(-1)) || (Array.from(head).some(_plantRad) && Array.from(head.slice(1)).some((c) => has(PLANT_HEAD, c)));
  }
  // 播种 种下一座花园: 자막은 어구 사이를 빈칸으로 끊는다. 60 种·有色人 种은 종류라 뒤가 심는 꼴일 때만
  const _zhongAfterGap = (s, i) => /[^一二两三四五六七八九十几百千万这那各某每多人0-9\s]\s+$/.test(s.slice(Math.max(0, i - 4), i).join('')) && isHan(s.slice(0, i).join('').trimEnd().slice(-1)) && /^(?:下了|下的|下一|出(?!现|口)|到|在|什么|庄稼)/.test(s.slice(i + 1, i + 4).join(''));

  // 6种语言·绝种了. "小明, 种什么因"처럼 문장부호 뒤 빈칸은 절 첫머리라 거르지 않는다
  const _zhongAfterPunct = (p, s, i) => /\s/.test(p) && /[,.!?;:，。！？；：]\s+$/.test(s.slice(Math.max(0, i - 3), i).join(''));
  const ZHONG_ROWS = [
    { id: '…种的·심은 것', read: 'zhong4', when: (p, n, pp, s, i) => n === '的' && _plantedDe(s, i) },
    // 위 줄에 안 걸린 种的는 기본 읽기로 두고 끝(아래 줄들이 대신 걸리면 안 된다)
    { id: '…种的·기본', read: null, when: (p, n) => n === '的' },
    // “碧罗雪”种苗: 따옴표로 묶은 품종 이름 뒤는 모종(명사)
    { id: '”种苗', read: 'zhong3', when: (p, n) => has('”」』', p) && n === '苗' },
    // 春种秋收·夏种(심기)
    { id: '春种·夏种', read: 'zhong4', when: (p, n) => has('春夏秋冬抢套', p) && !has('子类', n) },
    { id: '빈칸 뒤 种下·种出', read: 'zhong4', when: (p, n, pp, s, i) => /\s/.test(p) && _zhongAfterGap(s, i) },
    { id: '这种·各种·6种 → 기본', read: null, when: (p, n, pp, s, i) => has('这那各某哪另一二两三四五几多每同播品物杂变良绝', p) || (/[0-9\s]/.test(p) && !_zhongAfterPunct(p, s, i)) },
    // 换个种法(심는 방법). 那个种法律·三个种法官은 种(종류)이나 다른 말이라 法 뒤 글자로 뺀다
    { id: '个种法', read: 'zhong4', when: (p, n, pp, s, i) => p === '个' && n === '法' && !has('律规院官师令典制治学庭案', s[i + 2] || '') },
    // 种几盆花·种两亩地: 수 + 화분·그루·논밭 단위가 오면 심다. 这种几棵树의 这种은 위에서 걸렀다
    { id: '种几盆·两亩', read: 'zhong4', when: (p, n, pp, s, i) => /^[了过]?[一两几三四五六七八九十些半]+(?:盆|棵|株|亩)/.test(s.slice(i + 1, i + 6).join('')) },
    // 种子种在花园里: 앞 子는 단어 种子의 끝, 이 种은 동사
    { id: '子种在', read: 'zhong4', when: (p, n) => p === '子' && has('在入进到', n) },
    // 种花种在南方·把树种在院子里: 심을 것 + 种 + 在·到 + 장소는 동사. 树种·人种처럼 X种이 명사(품종)일 수 있는 말은 앞에 把가 있을 때만
    { id: '花种在·把…种在', read: 'zhong4', when: (p, n, pp, s, i) => has('在入进到', n) && (has('花菜草瓜豆苗秧', p) || (isHan(p) && s.slice(Math.max(0, i - 8), i).indexOf('把') >= 0)) },
    // 可以种在南方·应该种在路边·都种在山上·被种在温室里·这棵树种在院子里. 该种在市场上(这个品种)·树种在我国(树种 명사)는 위의 这·各 걸름이나 아래 조건을 못 넘겨 zhǒng 그대로
    { id: '都·被·可以…种在', read: 'zhong4', when: (p, n, pp) => has('在入进到', n) && (has('都被先再就也还正已', p) || (p === '以' && pp === '可') || (p === '合' && pp === '适') || (p === '该' && has('应不', pp)) || (p === '树' && has('棵株颗', pp))) },
    { id: '种着·种花·种树…', read: 'zhong4', when: (p, n, pp, s, i) => n === '着' || has('花树菜草田稻麦地瓜豆果玫玉', n) || (n === '水' && s[i + 2] === '稻') },
    { id: '种下', read: 'zhong4', when: (p, n, pp, s, i) => n === '下' && s[i + 2] !== '降' && !has('菌亚人异', p) },
    { id: '种了·种过', read: 'zhong4', when: (p, n, pp, s, i) => has('了过', n) && s[i + 2] !== '不' },
    // 种满了·种满鲜花(가득 심다)는 zhòng. 险种满足·这种满意·险种满期(종류 + 满足·满意·满期)는 뒤 글자로 거른다(这种·一种 같은 양사 꼴은 위에서 이미 빠짐)
    { id: '种满', read: 'zhong4', when: (p, n, pp, s, i) => n === '满' && !has('足意分额员载期', s[i + 2] || '') },
    // 树种好了·种完了(다 심다)는 zhòng. 了까지 붙은 꼴만 본다 — 险种出了问题·菌种活了처럼 X种(품종) 뒤 出·活은 명사 쪽이 흔해 넣지 않는다
    { id: '种好了·种完了', read: 'zhong4', when: (p, n, pp, s, i) => has('好完', n) && s[i + 2] === '了' },
    // 种不完·种不活(심다). 这种不完美의 这种은 위에서 걸렀고, 完整·活跃 같은 단어는 뒤 글자로 거른다
    { id: '种不完·种不活', read: 'zhong4', when: (p, n, pp, s, i) => n === '不' && has('完活', s[i + 2] || '') && !has('美整善全跃泼力动', s[i + 3] || '') },
    // 土地种蔬菜·改种双季稻·农民种小麦: 앞말이 종류·품종 쪽이 아니면 심다. 这种白菜는 위에서 걸렀다
    { id: '种+작물', read: 'zhong4', when: (p, n, pp, s, i) => !_kindBefore(p, pp) && !(has('上里', p) && has('类以属', pp)) && /^(?:白菜|青菜|萝卜|蔬菜|番茄|西红柿|黄瓜|冬瓜|土豆|玉米|棉花|小麦|麦子|水稻|稻子|双季稻|[一两]季|高粱|大豆|黄豆|花生|油菜|甘蔗|谷子|红薯|地瓜|南瓜|辣椒|茄子|葡萄|苹果|桔子|烟草|烤烟|茶树|果树|庄稼)/.test(s.slice(i + 1, i + 4).join('')) },
    // 返乡种茶·上山种茶叶
    { id: '种茶', read: 'zhong4', when: (p, n, pp) => n === '茶' && !_kindBefore(p, pp) },
    // 茶叶种出来了·种出最好的粮食. 出现·出口·出版처럼 出이 뒤 글자와 한 단어거나 险种出了问题 꼴이면 종류·품종
    { id: '种出', read: 'zhong4', when: (p, n, pp, s, i) => n === '出' && !_kindBefore(p, pp) && !has('现口血于版色资行售生缺格身路师人没入场租差', s[i + 2] || '') && !(s[i + 2] === '了' && has('问事毛故名', s[i + 3] || '')) },
    // 種什麼因得什麼果처럼 첫머리도
    { id: '怎么·如何种', read: 'zhong4', when: (p, n, pp) => (/^(?:怎么|怎样|如何)$/.test(pp + p) || p === '咋') && !has('类族子群属', n) },
    { id: '要·想·会…种+글자', read: 'zhong4', when: (p, n) => (has('在要想会去来能爱喜', p) || !isHan(p)) && isHan(n) && !has('类族子种', n) },
    // 山上种柳树·改种桑树·里面种有桃树·自己种。
    { id: '심다(앞말·장소·식물)', read: 'zhong4', when: (p, n, pp, s, i) => _zhongPlant(s, i) },
  ];

  const CHANG_ROWS = [
    // ── pinyin-pro 비교: 长
    // 织田信长. 写信长了는 앞말이 다르다
    { id: '信长(인명)', read: 'chang2', when: (p, n, pp, s, i) => p === '信' && !has('得了大', n) && pp !== '写' && pp !== '相' },
    // 长江实业. 增长实力·首长实地는 앞뒤가 다르다
    { id: '长实(회사)', read: 'chang2', when: (p, n, pp, s, i) => n === '实' && !has(ZHANG_PREV + CHIEF_PREV, p) && !has('力际践现效行惠在事施验干用体况质业话情习训', s[i + 2] || '') },
    // 长期驻扎
    { id: '长驻', read: 'chang2', when: (p, n, pp, s, i) => n === '驻' && !has(ZHANG_PREV + CHIEF_PREV, p) },
    // 极长的距离·话说得越长
    { id: '极长·说得越长', read: 'chang2', when: (p, n, pp, s, i) => (p === '极' || (p === '越' && pp === '得')) && !has('大高得出成', n) },
    // 时间长的·时间长有关: 길다
    { id: '时间长的', read: 'chang2', when: (p, n, pp, s, i) => p === '间' && pp === '时' && (n === '的' || n === '有') },
    // 有着长的耳朵: 길다
    { id: '著长的耳朵', read: 'chang2', when: (p, n, pp, s, i) => (p === '著' || p === '着') && n === '的' && has('耳鼻尾腿脖发毛', s[i + 2] || '') },
    // 边缘总长(전체 길이). 总长许某某는 직함
    { id: '边缘总长', read: 'chang2', when: (p, n, pp, s, i) => p === '总' && pp === '缘' },
    // 长街·长溪·长州·长干里·长水校尉·长山岛. 省长州政府처럼 직함 뒤는 자라다 쪽
    { id: '长街·长州(지명)', read: 'chang2', when: (p, n, pp, s, i) => (!has(ZHANG_PREV + CHIEF_PREV, p) && (has('街溪州', n) || (n === '山' && has('岛中县', s[i + 2] || '')))) || (n === '干' && s[i + 2] === '里') || (n === '水' && s[i + 2] === '校') || (n === '中' && s[i + 2] === '篇') },
    // 长工(머슴·인명). 长工作은 뒤가 다르다
    { id: '长工', read: 'chang2', when: (p, n, pp, s, i) => n === '工' && !has(ZHANG_PREV + CHIEF_PREV, p) && (!isHan(s[i + 2] || '') || has('按召去', s[i + 2])) },
    // 짝을 이루는 길다·짧다
    { id: '夏长冬短·手长脚短', read: 'chang2', when: (p, n, pp, s, i) => (has('夏冬手脚', p) && has('冬脚手夏', n) && s[i + 2] === '短') || (p === '短' && pp === '个' && has('呢理', n)) },
    // 축구 长传, 暗香长留
    { id: '长传球·暗香长留', read: 'chang2', when: (p, n, pp, s, i) => (n === '传' && has('球吊高', s[i + 2] || '')) || (n === '留' && p === '香') },
    { id: '长账期', read: 'chang2', when: (p, n, pp, s, i) => n === '账' && has('期龄', s[i + 2] || '') },
    // 脸长不是问题·脸长吗: 얼굴 길이. 脸长痘·脸长得像는 자라다
    { id: '脸长不是·脸长吗', read: 'chang2', when: (p, n, pp, s, i) => p === '脸' && (n === '吗' || (n === '不' && s[i + 2] === '是')) },
    // 在海外长住·打算长住(오래 머물다). 村长住在·校长住院은 앞 글자·院으로 갈린다
    { id: '长住', read: 'chang2', when: (p, n, pp, s, i) => n === '住' && s[i + 2] !== '院' && (has('外边儿想备算要期以可能', p) || (p === '里' && has('这那哪', pp)) || (p === '家' && pp === '老')) },
    // 头发有点儿长了: 길다
    { id: '头发有点长了', read: 'chang2', when: (p, n, pp, s, i) => n === '了' && /有(?:点儿?|些)$/.test(s.slice(Math.max(0, i - 3), i).join('')) },
    // 지명·물건 이름의 长. 村长桌上·部长除法처럼 직함 뒤면 자라다 쪽 판정에 맡긴다
    { id: '长津湖·长桌·长竿', read: 'chang2', when: (p, n, pp, s, i) => { const tail = s.slice(i + 1, i + 4).join(''); return /^(?:津湖|株潭)/.test(tail) || (!has(ZHANG_PREV + CHIEF_PREV, p) && /^(?:棉签|桌|竿|除法|编[》〉]|治(?:[、]|市(?!有)))/.test(tail)); } },
    // 长方 + 모양·물건(직함 뒤 方와 구별), 절 첫머리 长则 + 기간(院长则와 구별)은 길다.
    { id: '长方形', read: 'chang2', when: (p, n, pp, s, i) => { const tail = s.slice(i + 1, i + 4).join(''); return n === '方' && !has(ZHANG_PREV + CHIEF_PREV, p) && /^方(?:下巴|脸|桌|框|盒|纸片|形|体)/.test(tail); } },
    // 朝鲜长鼓(장구). 成长鼓励·部长鼓掌과 갈리게 앞말을 연주·나열 쪽으로 좁힌다
    { id: '长鼓', read: 'chang2', when: (p, n, pp, s, i) => n === '鼓' && (!isHan(p) || has('敲打击拍跳弹奏鲜的与和面起着个了支只是有', p) || (p === '人' && s[i + 2] === '舞')) && !has('励掌动劲足噪起吹', s[i + 2] || '') },
    { id: '长则+기간', read: 'chang2', when: (p, n, pp, s, i) => n === '则' && /(?:^|[，。；：、！？,.!?;:（(“「『])$/.test(s.slice(Math.max(0, i - 8), i).join('').trimEnd()) && /^则[一二三四五六七八九十百千万两几数半0-9０-９]+个?(?:年|月|周|星期|天|日|小时|分钟|秒钟?|季度|世纪)/.test(s.slice(i + 1, i + 16).join('')) },
    // 警钟长鸣·敢管长严·如此长的时间
    { id: '警钟长鸣·如此长的', read: 'chang2', when: (p, n, pp, s, i) => (p === '钟' && n === '鸣') || (p === '管' && n === '严') || (p === '此' && pp === '如' && has('的时', n)) },
    // 司务长·金库长·仙长: 직함·호칭
    { id: '司务长·仙长', read: 'zhang3', when: (p, n, pp, s, i) => ((p === '务' && pp === '司') || (p === '库' && pp === '金') || p === '仙') && (!isHan(n) || has('和与的', n)) },
    // 边境长为79公里(길이는 ~이다)
    { id: '长为…公里', read: 'chang2', when: (p, n, pp, s, i) => n === '为' && /^为约?[0-9０-９.]+(?:米|公里|厘米|毫米|英里|千米)/.test(s.slice(i + 1, i + 14).join('')) },
    // 两个等长的半场·五亿光年长、: 길이. 等长大了와 단위 없는 长은 아래 규칙
    { id: '等长·…米长，', read: 'chang2', when: (p, n, pp, s, i) => (p === '等' && n === '的' && s[i + 2] !== '时') || (/[0-9０-９一二三四五六七八九十百千万亿多几](?:光年|公里|千米|厘米|毫米|米)$/.test(s.slice(Math.max(0, i - 6), i).join('')) && (!n || has('，。、；！？,.;!?', n))) },
    { id: '署长', read: 'zhang3', when: (p, n, pp, s, i) => p === '署' && pp !== '部' && !has('期时远久达度途效江城', n) },
    // 滋长(자라나다)
    { id: '滋长', read: 'zhang3', when: (p, n, pp, s, i) => p === '滋' },
    // 中国机长(기장). 절 끝 长 판정이 cháng으로 가져간다
    { id: '机长', read: 'zhang3', when: (p, n, pp, s, i) => p === '机' && pp === '国' },
    // 河长(하천 책임자 직함): 河长制·各级河长·“河长+警长”. 黄河长约…(길이)는 앞뒤가 다르다
    { id: '河长', read: 'zhang3', when: (p, n, pp, s, i) => p === '河' && (has('制湖+＋', n) || has('级间', pp) || (pp === '行' && n !== '江') || (pp === '的' && !isHan(n))) },
    // 长焦(망원). 成长焦虑는 그대로
    { id: '长焦', read: 'chang2', when: (p, n, pp, s, i) => n === '焦' && !has('成生增助滋', p) },
    // 一条长蛇·灰白的长蛇. 部长蛇年祝福는 앞 글자가 다르다
    { id: '长蛇', read: 'chang2', when: (p, n, pp, s, i) => n === '蛇' && has('的条像如成', p) },
    // 螺旋长轴·椭圆的长轴. 成长轴·增长轴은 앞말이 자라다
    { id: '长轴', read: 'chang2', when: (p, n, pp, s, i) => n === '轴' && !has('成生增助滋', p) },
    // 定长字符串·一条长绳·鸣蝉长吟: 길다. 村长绳之以法·部长吟诗는 직함
    { id: '定长字符·长绳·长吟', read: 'chang2', when: (p, n, pp, s, i) => (p === '定' && n === '字' && s[i + 2] === '符') || ((n === '吟' || (n === '绳' && s[i + 2] !== '之')) && !has(ZHANG_PREV + CHIEF_PREV, p)) },
    // 长兴(지명)
    { id: '长兴', read: 'chang2', when: (p, n, pp, s, i) => n === '兴' && !has(ZHANG_PREV, p) && !has('趣致奋风', s[i + 2] || '') },
    // 长相守(오래 함께하다). 长相守旧는 생김새 长相
    { id: '长相守', read: 'chang2', when: (p, n, pp, s, i) => n === '相' && s[i + 2] === '守' && s[i + 3] !== '旧' },
    // 超长加班·超长续航(매우 긴). 超长辈·超长势처럼 長(어른·자라다)이 이어지면 둔다
    { id: '超长', read: 'chang2', when: (p, n, pp, s, i) => p === '超' && !has('官辈子老者势大', n) },
    // 剪成长而窄的纸条: 成长 단어가 가져가지 않게
    { id: '长而窄', read: 'chang2', when: (p, n, pp, s, i) => n === '而' && has('窄细尖扁直弯', s[i + 2] || '') },
    // 问长问短(이것저것 묻다)
    { id: '问长问短', read: 'chang2', when: (p, n, pp, s, i) => p === '问' && n === '问' && s[i + 2] === '短' },
    // 留长了头发(기르다)
    { id: '留长', read: 'chang2', when: (p, n, pp, s, i) => p === '留' },
    // 这条路长不长: A不A의 첫 长을 둘째 长(길다)과 맞춘다
    { id: '长不长', read: 'chang2', when: (p, n, pp, s, i) => n === '不' && s[i + 2] === '长' && !has('高大胖个', s[i + 3] || '') },
    // 比以往长很多·比去年长一些: 비교 기준이 시간·정도인 꼴. 사람이 자란 "比去年长高了"는 뒤 글자가 달라 해당 없음
    { id: '比…长很多', read: 'chang2', when: (p, n, pp, s, i) => /比(?:以往|往年|往常|去年|以前|过去|此前|上次|预期|原来|平时|通常|一般|其他|其它|同期|往届|上届)[^，。；！？,.;!?]{0,6}$/.test(s.slice(Math.max(0, i - 12), i).join('')) && /^(?:很多|许多|不少|一些|一点|得多|得很|多了|一截)/.test(s.slice(i + 1, i + 3).join('')) },
    // 时间长了·时间长些. 时间长高了·长胖(zhǎng)는 뒤 글자가 달라 해당 없음
    { id: '时间长了', read: 'chang2', when: (p, n, pp, s, i) => p === '间' && pp === '时' && has('了些点度达', n) },
    // 两米长·16页长·一英尺长(길이), 越长·更长·过长·很长(끝·的 앞), 长此以往·长颈·长筒·长腿·长管(긴 ~)은 cháng — 校长·成长·生长 쪽 판정보다 먼저 본다
    { id: '两米长·越长·长颈', read: 'chang2', when: (p, n, pp, s, i) => ((has('米尺寸页', p) || (p === '里' && pp === '英')) && (!isHan(n) || n === '的')) || (has('越更过略再很太', p) && (!isHan(n) || has('的了', n))) || has('此颈筒腿管步图吻跨滩而', n) || (has('的之', p) && !isHan(n)) || (has('可或', p) && has('可或', s[i + 2] || '')) || (has('再越更过略很太', p) && has('我你他它们就才也都', n)) || (n === '出' && (/[0-9]/.test(s[i + 2] || '') || has('很几一', s[i + 2] || ''))) || (p === '放' && !isHan(n)) || (n === '蛇' && s[i + 2] === '座') || (p === '常' && pp === '非' && !has('大成', n)) },
    { id: '직함 앞뒤(ZHANG_PREV·NEXT)', read: 'zhang3', when: (p, n, pp, s, i) => has(ZHANG_PREV, p) || has(ZHANG_NEXT, n) },
    // 回报周期长·路程长·寿命长: 절 끝에서 명사 뒤 长은 형용사 cháng. 处长·所长처럼 X长이 단어(직함)이거나 앞이 부사·대명사(在长·还长)면 제외
    // 숫자 앞은 아래 길이·자라다 판정으로 넘기고, 警长A·财务长Stephen처럼 직함 뒤 영문이면 zhǎng(长Leggings는 형용사라 그대로 cháng)
    // 副委员长、도 직함
    { id: '절 끝 명사+长', read: 'chang2', when: (p, n, pp, s, i) => !isHan(n) && !/[0-9０-９]/.test(n) && !(/[A-Za-z]/.test(n) && has('警务队班组科校厅部总董师社', p)) && isHan(p) && !has('在正还会要能又我你他她它们都也就才', p) && _loadWordSet() && !_wordCost.has(p + '长') && !_words.has(p + '长') && !_wordCost.has(pp + p + '长') && !_isTitle(pp, p, s, i) },
    { id: '직함(단어 목록 밖)', read: 'zhang3', when: (p, n, pp, s, i) => ((!isHan(n) && !/[0-9０-９]/.test(n)) || has('的和与及', n)) && _isTitle(pp, p, s, i) },
    // 这座桥长约五百米(약 ~ 길이). 校长约·家长约처럼 앞이 직함이면 위에서 zhǎng
    { id: '长约', read: 'chang2', when: (p, n, pp, s, i) => n === '约' },
    // 长30米·桌子长两米·这条河长三百公里(길이)는 cháng. 每天长3厘米·每长一厘米·又长了처럼 앞이 빈도·시간·부사면 자라다(zhǎng)라 뺀다
    { id: '长30米', read: 'chang2', when: (p, n, pp, s, i) => !has('每天年月周日又再还能会以都也就才只已了', p) && (/[0-9]/.test(n) || (isHan(p) && /^[一二两三四五六七八九十百千几半]+(?:米|厘米|毫米|公里|千米|公尺|英尺|英里|尺|寸|页)/.test(s.slice(i + 1, i + 8).join('')))) },
    // 超级长·舒了一口长气
    { id: '超级长·长气', read: 'chang2', when: (p, n, pp, s, i) => (p === '级' && pp === '超') || (p === '口' && n === '气') },
    // 长崎·长沙·长春·长城·长江·长宁
    { id: '长崎·长沙…', read: 'chang2', when: (p, n, pp, s, i) => has('崎沙春城江安白宁', n) },
    // 多长·写长信·长时间·队伍长极了·头发长长的 (成长时·校长时는 위에서 잡힌다)
    { id: '多长·写长信·长时间', read: 'chang2', when: (p, n, pp, s, i) => has('多够变封写篇发长', p) || has('时信裙胡耳长极', n) },
    // 又黑又长 (又长了一岁·又长出은 아래 기본 읽기)
    { id: '又黑又长', read: 'chang2', when: (p, n, pp, s, i) => p === '又' && !has('了个出得到', n) },
    // 기본 읽기가 zhǎng(成长·长大이 많아서)이라 "길다"쪽을 앞 글자로 잡는다
    { id: '不很太…长', read: 'chang2', when: (p, n, pp, s, i) => has('不很太真好最更挺较', p) },
  ];

  const DI_ROWS = [
    // 无目的地海上游·无目的地邮轮: 목적지 없이 가는 상품 이름이라 地가 目的地의 것. 无目的地漫游(de)는 상품명이 안 따라온다
    { id: '목적지 상품', read: 'di4', when: (p, n, pp, s, i) => p === '的' && pp === '目' && /^(?:海上游|邮轮|游轮|航班|航线)/.test(s.slice(i + 1, i + 4).join('')) },
    // 21个地市(성 아래 시 단위). 一个个地市场调查의 地는 부사 de
    { id: '个地市', read: 'di4', when: (p, n, pp, s, i) => p === '个' && pp !== '个' && n === '市' && s[i + 2] !== '场' },
    { id: '_liluoDe', read: 'de5', when: (p, n, pp, s, i) => _liluoDe(s, i) },
    // 适当地练·适当地锻炼: 뒤 동사가 목록 밖이어도 부사. 适当地区·适当地点은 땅
    { id: '适当地', read: 'de5', when: (p, n, pp) => p === '当' && pp === '适' && !has('区方点段理位势', n) },
    // 双膝跪地欢迎·跪地求婚: 무릎 꿇는 땅
    { id: '跪地', read: 'di4', when: (p) => p === '跪' },
    { id: '地三鲜', read: 'di4', when: (p, n, pp, s, i) => n === '三' && s[i + 2] === '鲜' },
    // …的发现地(발견된 곳). 惊喜地发现은 的가 없다
    { id: '的发现地', read: 'di4', when: (p, n, pp, s, i) => p === '现' && pp === '发' && s[i - 3] === '的' },
    // 一亩地(땅). 一亩一亩地는 부사 de
    { id: '一亩地', read: 'di4', when: (p, n, pp, s, i) => p === '亩' && has('一二两三四五六七八九十百千万几半0123456789', pp) && s[i - 3] !== '亩' },
    // 天干地支
    { id: '天干地支', read: 'di4', when: (p, n, pp, s, i) => p === '干' && pp === '天' && n === '支' },
    // 地月系·地月距离(지구와 달)
    { id: '地月', read: 'di4', when: (p, n, pp, s, i) => n === '月' && !has('亮底初末份中光色', s[i + 2] || '') },
    // 地膜(멀칭 비닐). 虔诚地膜拜는 부사
    { id: '地膜', read: 'di4', when: (p, n, pp, s, i) => n === '膜' && s[i + 2] !== '拜' },
    // 科研重地·军事重地(중요한 곳). 慎重地·严重地는 부사 de
    { id: '重地', read: 'di4', when: (p, n, pp, s, i) => p === '重' && has('研事库房', pp) },
    // 下地干活·收割机下地一趟(밭에 나가다)의 下地. 自上而下地·居高临下地는 부사
    { id: '下地', read: 'di4', when: (p, n, pp, s, i) => p === '下' && !has('而临私低天脚眼', pp || '') && /^(?:干活|干农活|劳动|一趟|走路)/.test(s.slice(i + 1, i + 4).join('')) },
    // 主要分布地(분포지). 广泛地分布地·는 부사
    { id: '分布地', read: 'di4', when: (p, n, pp, s, i) => p === '布' && pp === '分' && has('要的', s[i - 3] || '') && (!isHan(n) || has('是为之', n)) },
    // 属地公安机关·属地管理(관할 지역)
    { id: '属地', read: 'di4', when: (p, n, pp, s, i) => p === '属' },
    // 和地保·被地保训斥(옛 지방 말단 地保). 保护·保持 따위는 부사 地 + 동사
    { id: '地保', read: 'di4', when: (p, n, pp, s, i) => has('和被了', p) && n === '保' && !has('护持证存留障养险暖鲜健密修洁安全卫值释管', s[i + 2] || '') },
    { id: '_diAdvVerb', read: 'de5', when: (p, n, pp, s, i) => _diAdvVerb(s, i) },
    // ‘抠抠搜搜’地·“啪”地一下·“顺利”地变更: 따옴표로 묶은 말 뒤는 부사 de. “高风险”地区·「足本」地位처럼 地 + 뒤 글자가 단어면 명사
    { id: '따옴표 뒤 地', read: 'de5', when: (p, n, pp, s, i) => /[’”」』]/.test(p) && isHan(pp) && isHan(n) && !(_loadWordSet() && (_wordCost.has('地' + n) || _words.has('地' + n))) },
    // 奇迹般地，·再一次地，·胜利地。·钻心地疼·潜在地·从无到有地·尽可能多地: 끝 글자가 장소 명사·"여러 곳"과 겹치지만 부사다
    { id: '奇迹般地·再一次地', read: 'de5', when: (p, n, pp, s, i) => { const before = s.slice(Math.max(0, i - 4), i).join(''), after = s.slice(i + 1, i + 4).join(''); return ((p === '般' || before.endsWith('再一次')) && !isHan(n)) || /(?:胜利|钻心|潜在|从无到有|尽可能多)$/.test(before); } },
    // 地心引力·地磁场·地衣·绝地武士·类地行星·栖地·办公地·扫完地·离地·设身处地·优胜美地: 단어 목록에 없는 "땅·곳" dì. 磁化·拒绝地·滔滔不绝地·近距离地·若即若离地는 부사라 뺀다(绝·离은 뒤 말까지 본다)
    { id: '地心·地磁·绝地…', read: 'di4', when: (p, n, pp, s, i) => { const before = s.slice(Math.max(0, i - 4), i).join(''), after = s.slice(i + 1, i + 4).join(''); return /^心(?:引力|说)/.test(after) || (n === '磁' && s[i + 2] !== '化') || (n === '衣' && (!isHan(p) || has('种的是和与', p))) || (p === '绝' && !has('不痛恶拒断隔杜灭根弃谢决', pp) && /^(?:武士|求生|议会|大师|反击|长老|组织|圣殿|归来|系列|重生|禁止|老鼠|逢生)/.test(after + s.slice(i + 4, i + 5).join(''))) || (p === '类' && after.startsWith('行星')) || p === '栖' || /(?:办公|设身处|优胜美|[扫拖擦][完好干])$/.test(before) || (p === '离' && !has('分游脱流撤逃隔距疏即神迷', pp) && has('面高间飞太约后不悬升就一二三四五六七八九十0123456789', n)); } },
    // 意气昂扬地步入场内(步가 DI_ADV_BLOCK_NEXT라 아래 대체 규칙이 못 잡는다)
    { id: '步入', read: 'de5', when: (p, n, pp, s, i) => n === '步' && s[i + 2] === '入' && isHan(p) && !has(DI_NOT_PREV, p) && !has(DI_ADV_BLOCK_PREV, p) },
    // 意外地·无一例外地·之外地(부사)와 显著地(着地 뒤라 dì로 가던 것). 外地人·海外地区는 pp·n으로 거른다. 外地 단어가 먼저 묶지 않게 WORD_BLOCK도 같은 꼴을 비킨다
    { id: '意外地·显著地', read: 'de5', when: (p, n, pp, s, i) => (p === '外' && has('意例之', pp) && !has('人区点方址带', n)) || ((p === '着' || p === '著') && pp === '显') },
    // 北京、上海等地(곳). 平等地对待·同等地·对等地는 부사 de
    { id: '…等地', read: 'di4', when: (p, n, pp, s, i) => p === '等' && !has('平同对均', pp) },
    // 实地调研·实地考察(현장). 真实地·确实地는 부사 de
    { id: '实地', read: 'di4', when: (p, n, pp, s, i) => p === '实' && isHan(n) && !has('真确如诚忠扎老踏切朴务充事坚结现翔详其憨平厚殷笃写求落密壮瓷牢虚着委照严其实打', pp) },
    // 多地出现强降雨·两地相距·粤港澳三地(여러 곳). 更多地关注·多多地·接二连三地·再而三地·三三两两地는 부사 de
    { id: '多地·两地·三地', read: 'di4', when: (p, n, pp, s, i) => has('多两三', p) && !has('更最较越许太很非极过多', pp) && !(p === '三' && has('连而', pp)) && pp !== p },
    // 自然保护地(보호구역)
    { id: '保护地', read: 'di4', when: (p, n, pp, s, i) => p === '护' && pp === '保' },
    // 回去种地 (这种地方의 地는 아래 규칙이 dì로 읽는다)
    { id: '种地', read: 'di4', when: (p, n, pp, s, i) => p === '种' && !has('这那各某哪另一二两三四五几多每同', pp) },
    // 高高地·大大地는 부사. 日本本地化의 本本地만 반복 부사가 아니다
    { id: '高高地', read: 'de5', when: (p, n, pp, s, i) => p !== '' && p === pp && isHan(p) && p !== '本' },
    // 耐心地·细心地. 小心地滑·小心地震·小心地板는 "조심해, 바닥"이라 dì
    { id: '耐心地', read: 'de5', when: (p, n, pp, s, i) => p === '心' && has('耐细小专开放用诚热虚', pp) && !has('滑震板面雷毯下上', n) },
    { id: '_isNounDi', read: 'di4', when: (p, n, pp, s, i) => isNounDi(s, i) },
    // 地表·地热·栖息地·湿地·甘地: 단어 표에는 dì 단어가 없어(글자 기본 읽기와 같아 빌드가 뺀다) 앞뒤 글자만 보고 de로 가던 것 — 띄어쓰기 단어 목록이 地를 한 덩어리로 묶으면 명사 dì
    // 地로 시작하는 덩어리는 地被·地学·地拉처럼 부사 地 + 동사가 우연히 단어인 꼴이 많아(轻易地被·系统地学习) 명사 둘째 글자일 때만 인정한다
    // 단 단어 목록이 부사 꼴을 통째로 담은 것(忽地·特地·猛地·系统地·伤心地)은 de라 뺀다
    // 直接了当地: 읽기 단어 표의 네 글자 성어가 앞 글자를 가져갔는데 분할은 当地로 묶는다 — 성어 뒤 地는 부사.
    // 두 글자 단어로 넓히면 在场|地가 在|场地(dì)를 가로챈다
    { id: '성어+当地', read: 'de5', when: (p, n, pp, s, i) => { const sg = _segAt(s, i); return sg[1] === i + 1 && sg[0] === i - 1 && i >= 4 && _words.has(s.slice(i - 4, i).join('')); } },
    { id: '단어 덩어리 地', read: 'di4', when: (p, n, pp, s, i) => { const sg = _segAt(s, i); return sg[1] - sg[0] >= 2 && sg[1] - sg[0] <= 4 && (sg[1] === i + 1 ? DI_ADV_UNIT.indexOf(s.slice(sg[0], sg[1]).join('')) < 0 : sg[0] === i && has('表衣势磁心处', n)); } },
    // 积极地·极大地: 极地·大地 명사 목록에 끝 글자가 걸려 dì로 가던 부사. 极大地는 极·更·最 같은 정도어 뒤 大(大地는 명사)라서 가려낸다
    { id: '积极地·极大地', read: 'de5', when: (p, n, pp, s, i) => (p === '极' && has('积消', pp)) || (p === '大' && has('极更最较越太很非', pp)) },
    // 逐渐地，·同样地，·奇迹般地、: 문장부호가 바로 뒤따르는 地는 부사(수식어를 앞으로 뺀 꼴). 명사 X地는 위에서 단어로 먼저 걸렀다
    // 앞이 한 글자 동사·명사면(购地，·置于死地？) 명사 地일 수 있어 둔다
    { id: '부호 앞 地', read: 'de5', when: (p, n, pp, s, i) => isHan(p) && has('，,、；？', n) && !has(DI_NOT_PREV, p) && !has(DI_ADV_BLOCK_PREV, p) && (has(DI_COMMA_PREV, p) || (i >= 2 && _segAt(s, i - 1)[1] - _segAt(s, i - 1)[0] >= 2)) },
    // 最重要地是·不幸地是·清楚地是: 앞이 두 글자 이상 부사구면 地是는 원문 오타(的是)라도 읽기는 de
    { id: '…地是', read: 'de5', when: (p, n, pp, s, i) => { const sg = _segAt(s, i); return n === '是' && isHan(pp) && !has(DI_NOT_PREV, p) && !has(DI_ADV_BLOCK_PREV, p) && sg[1] - sg[0] === 1; } },
    { id: 'DI_NEXT', read: 'de5', when: (p, n, pp, s, i) => has(DI_NEXT, n) && p !== '' && !has(DI_NOT_PREV, p) && !has(DI_ADV_BLOCK_PREV, p) },
    // 相当地舒适(当地는 단어가 먼저 잡는다)
    { id: '相当地', read: 'de5', when: (p, n, pp, s, i) => p === '当' && pp === '相' && isHan(n) },
    { id: '正确地“', read: 'de5', when: (p, n, pp, s, i) => { if (!has('“‘「『"', n)) return false; const before = s.slice(Math.max(0, i - 4), i).join(''); return DI_ADV_END.test(before) || DI_QUOTE_ADV.test(before); } },
    // 앞이 한 글자 이상 한자이고 부사 막는 글자가 아닐 때: 뒤가 한자면 부사 de(뒤 글자가 막는 목록이면 제외), 쉼표 앞이면 DI_COMMA_PREV일 때만
    { id: '한자 뒤 地+한자', read: 'de5', when: (p, n) => p !== '' && isHan(p) && !has(DI_ADV_BLOCK_PREV, p) && !has(DI_NOT_PREV, p) && isHan(n) && !has(DI_ADV_BLOCK_NEXT, n) },
  ];

  // 得过+띄어쓰기 단어(得过一次大大病·得过麻疹)면 dé 판정을 접고 기본 읽기로 둔다
  const _deGuoWord = (s, i) => {
    const k = i + 2 + (/^[一几两][次场]/.test(s.slice(i + 2, i + 4).join('')) ? 2 : 0);
    const sg = _segAt(s, k);
    return sg[0] === k && sg[1] - k >= 2 && !has('我你他她它', s[k] || '');
  };
  const DE_ROWS = [
    // 是不是得往外铲: 물음 속의 의무. 是不是得到·得病·得罪는 dé
    { id: '是不是得+동사', read: 'dei3', when: (p, n, pp, s, i) => s.slice(Math.max(0, i - 3), i).join('') === '是不是' && isHan(n) && !has('到了罪病知意奖分过救益体逞', n) },
    // 都得2到3次才能…(걸린다). 都得3次冠军·都得了3次는 획득
    { id: '都得N次…才', read: 'dei3', when: (p, n, pp, s, i) => p === '都' && /^得[0-9０-９]+(?:[到至~〜-][0-9０-９]+)?(?:次|遍|趟|个?小时|分钟|天|周|个月)[^，。！？；,.!?;]{0,6}才/.test(s.slice(i, i + 22).join('')) },
    // 가능보어와 획득·질병을 일반 得过 및 대명사 뒤 의무 판정보다 먼저 확인
    // 法律文의 始得成立(그제야 ~할 수 있다). 开始得很早의 得는 de
    { id: '始得成立', read: 'de2', when: (p, n, pp, s, i) => p === '始' && pp !== '开' && /^得(?:成立|生效|行使|设立|请求)/.test(s.slice(i, i + 3).join('')) },
    { id: '抵过', read: 'de5', when: (p, n, pp, s, i) => p === '抵' && n === '过' },
    { id: '她得这个病', read: 'de2', when: (p, n, pp, s, i) => has('我你他她们', p) && /^[这那][个种]病(?!人|房|区|例|号)/.test(s.slice(i + 1, i + 5).join('')) },
    { id: '一心想到', read: 'de2', when: (p, n, pp, s, i) => p === '想' && pp === '心' && s[i - 3] === '一' && n === '到' && isHan(s[i + 2] || '') },
    // 문어체 便得一山·遂得一人. 方便得…처럼 단어 끝인 便은 제외
    { id: '便得一山', read: 'de2', when: (p, n, pp, s, i) => has('便遂', p) && !isHan(pp) && n === '一' && has('山人', s[i + 2] || '') && clauseEnd(s[i + 3] || '') },
    // 절차를 밟아야 하는 행위 또는 수량 주어 뒤 직접 처리해야 하는 동작
    { id: '排队·入场(절차)', read: 'dei3', when: (p, n, pp, s, i) => i >= 2 && n === '排' && s[i + 2] === '队' && /(?:住店|入场|买票|进站|上车|挂号)$/.test(s.slice(i - 2, i).join('')) },
    { id: '个+自行', read: 'dei3', when: (p, n, pp, s, i) => p === '个' && has('两几三四五六七八九十', pp) && /^自行(?:建立|解决|办理|准备|安排)/.test(s.slice(i + 1, i + 5).join('')) },
    // 要廉价得多·要现实得多: 뒤가 끊기는 得多는 비교의 de. 得多喝水(děi)는 뒤에 말이 이어진다
    { id: '得多(비교)', read: 'de5', when: (p, n, pp, s, i) => n === '多' && (!isHan(s[i + 2] || '') || s[i + 2] === '了') && p !== '所' },
    // 要想得到好的结果(얻으려면)
    { id: '要想得到', read: 'de2', when: (p, n, pp, s, i) => p === '想' && pp === '要' && n === '到' && isHan(s[i + 2] || '') },
    // 堵得慌·闷得慌(몹시 ~하다)·算得了什么: 보어 de
    { id: '慌·算得了', read: 'de5', when: (p, n, pp, s, i) => n === '慌' || (p === '算' && /^了(?:什么|甚么|啥|事|几)/.test(s.slice(i + 1, i + 4).join(''))) },
    // 可能得轻轻地晃(해야 한다)
    { id: '可能得轻轻地', read: 'dei3', when: (p, n, pp, s, i) => ((p === '能' && pp === '可') || (p === '许' && pp === '也') || (p === '概' && pp === '大')) && n === s[i + 2] && s[i + 3] === '地' },
    // 多得以至于放不下(정도보어 + 以至于). 得以至此는 dé 그대로
    { id: '得以至于', read: 'de5', when: (p, n, pp, s, i) => n === '以' && s[i + 2] === '至' && s[i + 3] === '于' },
    // 录得增长·录得雨量(기록해 얻다 dé). 记录得很清楚처럼 录가 앞 글자와 한 낱말이거나 뒤가 정도 말이면 보어 de.
    // 实录·目录·名录·转录는 뺐다: 其实录得·项目录得·按年转录得亏损이 흔한 dé 꼴이다
    { id: '录得(보어)', read: 'de5', when: (p, n, pp, s, i) => (p === '录' && !has('记纪收登刻抄摘附补摄', pp || '')) && /^(?:很(?![高大多])|太|非常|清楚|清晰|不清|不错|不太|好(?:不好|吗|了)|下来|下去|进去)/.test(s.slice(i + 1, i + 5).join('')) },
    { id: '录得(획득)', read: 'de2', when: (p, n, pp, s, i) => p === '录' && !has('记纪收登刻抄摘附补摄', pp || '') },
    { id: '_deiLeave', read: 'dei3', when: (p, n, pp, s, i) => _deiLeave(s, i) },
    // 뒤 글자를 정도보어 꼴로 좁힌다: 小心得传染病(병에 걸리다)는 dé
    { id: '心+得(보어)', read: 'de5', when: (p, n, pp, s, i) => p === '心' && has(XIN_FEEL, pp) && has('不很像笑多直发跳哭睡快连整要下厉彻几呕哇问吃', n || '　') },
    // 轻易可得·唾手可得·如鱼得水·得来速(drive-through)·占得先机는 dé
    { id: '可得·如鱼得水', read: 'de2', when: (p, n, pp, s, i) => (has('满高低零', n) && s[i + 2] === '分') || (p === '可' && !isHan(n)) || (n === '先' && s[i + 2] === '机') || (p === '鱼' && pp === '如') || (n === '来' && s[i + 2] === '速') },
    // 她得知道·我得去(해야 한다). 得知·得想 같은 단어는 단어 표가 먼저 잡는다
    { id: '我得去', read: 'dei3', when: (p, n, pp, s, i) => has('我你他她它们咱', p) && has('知想去走做买吃看学说问听写读用带准', n) },
    // ，得早点起床·得起床了: 절 첫머리 得 + 재촉·기상
    { id: '，得早点', read: 'dei3', when: (p, n, pp, s, i) => !isHan(p) && /^(?:早点|早些|赶紧|赶快|抓紧|马上|起床|起身|起早|起诉(?!讼))/.test(s.slice(i + 1, i + 4).join('')) },
    // 鱼得水·乃得还·寻得·得赦免, 各得20400锭·得34胜(받다). 寻得到는 보어 de
    { id: '鱼得水·乃得·寻得·得34胜', read: 'de2', when: (p, n, pp, s, i) => (p === '鱼' && n === '水') || p === '乃' || (p === '寻' && !has('到着见', n)) || n === '赦' || (p === '各' && /[0-9０-９]/.test(n)) || /^[0-9０-９]+(?:胜|票|金|银|铜)/.test(s.slice(i + 1, i + 7).join('')) },
    // 深得同袍敬佩(매우 얻다). 藏得深得很·深得多는 보어라 앞말이 있으면 뺀다
    { id: '深得', read: 'de2', when: (p, n, pp, s, i) => p === '深' && (!isHan(pp) || has('其并也很', pp)) && !has('很多让令叫使人可不', n) },
    { id: 'DE_GET_PREV(기본)', read: null, when: (p, n, pp, s, i) => has(DE_GET_PREV, p) },
    // 悠然自得·自得其乐·洋洋自得. 亲自得去·独自得面对는 "해야 한다"
    { id: '自得', read: 'de2', when: (p, n, pp, s, i) => p === '自' && !has('亲各独私擅', pp) },
    { id: '병(ILL)', read: 'de2', when: (p, n, pp, s, i) => !has(ILL_NOT_PREV, p) && (ILL_AFTER.test(s.slice(i + 1, i + 14).join('')) || ILL_COLD.test(s.slice(i + 1, i + 8).join(''))) },
    // 还得过奖·得过很多大奖: 상을 받은 적(dé). 还得过去领奖처럼 过 뒤에 가다·주다 동사가 있으면 해야 한다(děi)
    { id: '得过奖', read: 'de2', when: (p, n, pp, s, i) => n === '过' && !has('跑说比斗打赢考走飞游抵敌胜强', p) && /^过(?:[一二两三四五六七八九十几许很多不少]{0,3}[次个项届座枚]?)?[^领颁发去来天才能给兑抽评设过，。；！？,.;!?]{0,6}?(?:奖(?![金励惩]|学金?(?:审|评|面|考|申|答))|冠军|金牌)/.test(s.slice(i + 1, i + 14).join('')) },
    // 得过且过
    { id: '得过且过', read: 'de2', when: (p, n, pp, s, i) => n === '过' && s[i + 2] === '且' },
    // 明年得冠军. 记得冠军是谁의 得는 앞 단어 몫
    { id: '冠军·金牌', read: 'de2', when: (p, n, pp, s, i) => /^(?:冠军|亚军|季军|金牌|银牌|铜牌)/.test(s.slice(i + 1, i + 3).join('')) && !has(DE_WORD_PREV + '觉使', p) },
    // 每人得一份
    { id: '每人得一份', read: 'de2', when: (p, n, pp, s, i) => /(?:每(?:人|户|家|组|队)|各)$/.test(s.slice(Math.max(0, i - 2), i).join('')) && /^[一两三四五六七八九十0-9]+份/.test(s.slice(i + 1, i + 5).join('')) },
    // 比对方多得几票
    { id: '多得几票', read: 'de2', when: (p, n, pp, s, i) => p === '多' && /^[一两几三四五六七八九十0-9]+(?:票|分(?![钟之]))/.test(s.slice(i + 1, i + 5).join('')) },
    // 先得一分(득점)
    { id: '先得一分', read: 'de2', when: (p, n, pp, s, i) => p === '先' && /^一分(?![钟之耕一])/.test(s.slice(i + 1, i + 4).join('')) },
    // 继承得来的财富·得来不易: 얻다(dé). 合得来的·划得来的는 가능보어라 앞 글자를 획득 쪽으로만 받는다
    // 纸上得来终觉浅
    { id: '得来', read: 'de2', when: (p, n, pp, s, i) => n === '来' && ((s[i + 2] === '的' && (has('承累研费索易杀挖手', p) || (p === '上' && has('瑚纸手身', pp)))) || /^来(?:之?不易|全不费|有多么?不易)/.test(s.slice(i + 1, i + 7).join('')) || (p === '上' && pp === '纸')) },
    // 亲自得去·独自得面对
    { id: '亲自得去', read: 'dei3', when: (p, n, pp, s, i) => p === '自' && has('亲独', pp) && isHan(n) && !has('到出知以', n) },
    // 这雨得下一整天
    { id: '雨得下', read: 'dei3', when: (p, n, pp, s, i) => has('雨雪', p) && n === '下' },
    // 书得在两周内还
    { id: '得在…内', read: 'dei3', when: (p, n, pp, s, i) => n === '在' && !has(DE_WORD_PREV + '觉使', p) && /^在[^，。；！？]{1,8}?(?:内|之前|以前)(?:还|交|完成|提交|办|缴|付|归还)/.test(s.slice(i + 1, i + 16).join('')) },
    // 她表现得出色: 得出 단어를 푼 뒤의 보어 de
    { id: '得出(보어)', read: 'de5', when: (p, n, pp, s, i) => n === '出' && isHan(p) && _deComplOut(s, i) },
    { id: 'DEI_NOUN', read: 'dei3', when: (p, n, pp, s, i) => DEI_NOUN_BEFORE.test(s.slice(Math.max(0, i - 5), i).join('')) && DEI_NOUN_AFTER.test(s.slice(i + 1, i + 4).join('')) },
    { id: 'DEI_TO_PLACE', read: 'dei3', when: (p, n, pp, s, i) => DEI_TO_PLACE.test(s.slice(Math.max(0, i - 5), i).join('')) && DEI_DURATION.test(s.slice(i + 1, i + 8).join('')) },
    // dé 일반 조건 — A 수 사이: 三乘以四得十二 / B 得过 + (一次) + 띄어쓰기 단어: 得过一次大病·得过麻疹(V得过 "이기다"는 앞이 跑说比…, 뒤가 대명사면 제외) / D 得的是: 她得的是感冒(说得的是 같은 오타 제외)
    { id: '수 사이(기본)', read: null, when: (p, n, pp, s, i) => /[0-9０-９一二两三四五六七八九十百千万]/.test(p) && /[0-9０-９一二两三四五六七八九十百千万]/.test(n) },
    { id: '得过+단어(기본)', read: null, when: (p, n, pp, s, i) => n === '过' && !has('跑说比斗打赢考走飞游', p) && _deGuoWord(s, i) },
    { id: '得的是(기본)', read: null, when: (p, n, pp, s, i) => n === '的' && s[i + 2] === '是' && !has('说做写唱指', p) },
    // 득점·병·수학(十分은 정도 부사라 숫자에서 뺀다): 得一分·10分中得了3分·正正得正·加偶数得偶(결과를 얻다), 得过麻疹·我奶奶得的是抑郁症(병에 걸리다)는 dé. 앞이 대명사·한 글자 동사인 跑得过·说得的는 de
    { id: '得一分(기본)', read: null, when: (p, n, pp, s, i) => /^了?(?:[0-9０-９]+|[一二两三四五六七八九])分(?![五裂之])/.test(s.slice(i + 1, i + 6).join('')) && !has(DEI_PREV + DEI_ADV_PREV, p) },
    { id: '得正·得偶(기본)', read: null, when: (p, n, pp, s, i) => has('正偶奇', n) && !isHan(s[i + 2] || '，') },
    // 有人得有勇气: 사람이 용기를 가져야 한다. 活得有尊严은 한 글자 동사라 해당 없음
    { id: '人得有', read: 'dei3', when: (p, n, pp, s, i) => p === '人' && n === '有' },
    // 那可得时间(děi 시간이 든다)·免费可得时(dé)
    { id: '可得时间', read: 'dei3', when: (p, n, pp, s, i) => p === '可' && n === '时' && s[i + 2] === '间' },
    { id: '可得时(기본)', read: null, when: (p, n, pp, s, i) => p === '可' && n === '时' },
    { id: 'DE_ONLY_NEXT(기본)', read: null, when: (p, n, pp, s, i) => has(DE_ONLY_NEXT, n) },
    // 八点就得到公司(회사에 도착해야 한다). 就得到公司的认可처럼 的가 이으면 dé
    { id: '就得到公司', read: 'dei3', when: (p, n, pp, s, i) => has('就才都', p) && n === '到' && /^[公学机车医单][司校场站院位]([，。！？,.!?]|$)/.test(s.slice(i + 2, i + 5).join('')) },
    // ，得为孩子着想
    { id: '得为…着想', read: 'dei3', when: (p, n, pp, s, i) => !isHan(p) && n === '为' && /^为[一-鿿]{1,4}着想/.test(s.slice(i + 1, i + 9).join('')) },
    // 太长了，得改短·得换一个·得打点滴(해야 한다). 절 첫머리 得+동사
    { id: '，得+동사', read: 'dei3', when: (p, n, pp, s, i) => !isHan(p) && has('改换加补修赶找充打另花', n) },
    // 쉼표 뒤 得在家休息 (记得在·觉得在·值得在는 앞이 한자라 해당 없음)
    { id: '，得在', read: 'dei3', when: (p, n, pp, s, i) => p !== '' && !isHan(p) && n === '在' },
    // 否则得赔钱·不然得迟到(~해야 한다). 原则得·自然得처럼 则·然 한 글자로는 넓히지 않고, 得病·得罪·得利처럼 뒤가 dé인 말은 뺀다
    { id: '否则得', read: 'dei3', when: (p, n, pp, s, i) => ((pp === '否' && p === '则') || (pp === '不' && p === '然')) && !has('到不了出以知罪益病奖胜分势利宠救', n) },
    // 他想得到你的饼干·想得到什么·想得到的答案도 dé(원하는 것을 얻다). 대명사 뒤에는 的·们이 올 때만 — 我想得到你会来(떠올릴 수 있다)는 de // 最想得到(얻고 싶다)는 dé. 你想得到吗(떠올릴 수 있다)는 아래 de
    { id: '想得到(기본)', read: null, when: (p, n, pp, s, i) => p === '想' && n === '到' && (has('最很都就才真好更太还又只常总', pp) || s[i + 2] === '一' || has('的什些这那', s[i + 2] || '') || /^(?:任何|更多|很多)/.test(s.slice(i + 2, i + 4).join('')) || (has('你他她它我', s[i + 2] || '') && has('的们', s[i + 3] || ''))) },
    // 画得出来吗·观察得到。·摸得到，: 동사 뒤 得到·得出来가 절 끝(문장부호·吗)에서 닫히면 가능보어 de다. 得到 뒤에는 목적어가 와서 획득(dé)은 닫히지 않는다. 부정·부사·于 뒤는 제외(没得到。)
    { id: '观察得到', read: 'de5', when: (p, n, pp, s, i) => (n === '到' || (n === '出' && has('来去', s[i + 2] || ''))) && isHan(p) && !has('我你他她它们谁也就都还已又才这那您咱没有不别未再于', p) && clauseEnd(s[i + (n === '到' ? 2 : 3)] || '') },
    // 还是得到这里来住·我得到那儿去: 뒤가 곳 + 来·去면 "~해야 한다"(얻은 것이 아니다)
    { id: '还是得到这里来', read: 'dei3', when: (p, n, pp, s, i) => n === '到' && /^[这那](?:里|儿)[来去]/.test(s.slice(i + 2, i + 5).join('')) && (has(DEI_PREV + DEI_ADV_PREV, p) || (p === '是' && pp === '还')) },
    // 问题得到了解决·工作得到认可의 명사 뒤는 dé, 看得到·做得到만 de. 算得了什么·好得了吗는 了가 liǎo라 得도 de
    { id: '得到了·看得到', read: 'de5', when: (p, n, pp, s, i) => has('到出了', n) && (has(DE_VERB_PREV, p) || (n === '了' && _vDeLiao(s, i + 1))) },
    { id: '得到·得出·得了(기본)', read: null, when: (p, n, pp, s, i) => has('到出了', n) },
    // 得花上两个星期·得花多少钱. 花가 꽃이 되는 长得花枝·看得花了眼은 뒤 글자가 달라 해당 없음
    { id: '得花', read: 'dei3', when: (p, n, pp, s, i) => n === '花' && (has('上多少几很两一二三四五六七八九十点0123456789', s[i + 2]) || (s[i + 2] === '不' && s[i + 3] === '止')) },
    // 你一定得来는 děi. 你一定得到了는 위 到出了 판정이 먼저 dé로 잡아 여기 오지 않는다. 他决定得很快는 定 한 글자라 해당 없음
    { id: '一定得', read: 'dei3', when: (p, n, pp, s, i) => p === '定' && pp === '一' && isHan(n) },
    // 还是得死
    { id: '还是得', read: 'dei3', when: (p, n, pp, s, i) => p === '是' && pp === '还' && isHan(n) },
    // 今晚得加班·今天得把 (今天得到·今天得出은 위 到出了 판정이 먼저 잡는다)
    { id: '今晚得', read: 'dei3', when: (p, n, pp, s, i) => has('今明昨', pp) && has('天晚夜早', p) && isHan(n) },
    // 多劳多得처럼 문장 끝 多得은 dé (多得很은 뒤가 한자라 아래로)
    { id: '多得(기본)', read: null, when: (p, n, pp, s, i) => p === '多' && !isHan(n) },
    // 出国前得先去(시간 말 뒤)
    { id: 'lead+DEI_NEXT', read: 'dei3', when: (p, n, pp, s, i) => { const lead = !isHan(p) || has(DE_LEAD_PREV, p); return lead && has(DEI_NEXT + '赶翻给拿', n) && (p === '' || !isHan(p) || has(DEI_PREV + DEI_ADV_PREV, p) || (n === '先' && has('前后', p))); } },
    { id: 'DEI_PREV+한자', read: 'dei3', when: (p, n, pp, s, i) => has(DEI_PREV + DEI_ADV_PREV, p) && isHan(n) },
    // 앞이 명사·대명사 주어, 뒤가 동사구면 děi (조건은 _deiAfterSubject)
    { id: '_deiAfterSubject', read: 'dei3', when: (p, n, pp, s, i) => _wordPos && _deiAfterSubject(s, i) },
    { id: '_deiAfterJob', read: 'dei3', when: (p, n, pp, s, i) => _deiAfterJob(s, i) },
    // 每次都得2小时·还得三天: 부사·대명사 뒤 得 + 수 + 시간·돈 단위는 "걸리다·들다"의 děi (得一百分 같은 점수는 단위가 달라 해당 없음)
    { id: '得+수+단위', read: 'dei3', when: (p, n, pp, s, i) => has(DEI_PREV + DEI_ADV_PREV, p) && /^[0-9０-９.一二两三四五六七八九十百千万几半]+个?(?:小时|分钟|钟头|天|周|星期|月|年|秒|块|元)/.test(s.slice(i + 1, i + 10).join('')) },
    { id: 'DE_NEXT(DE_PLAIN)', read: DE_PLAIN, when: (p, n, pp, s, i) => has(DE_NEXT, n) && p !== '' && !has(DE_WORD_PREV, p) },
    { id: 'DE_PLAIN', read: DE_PLAIN, when: (p, n, pp, s, i) => isHan(p) && !has(DE_WORD_PREV, p) },
  ];

  const _weiBefore = (s, i) => s.slice(Math.max(0, i - 12), i).join('');
  const _weiTail = (s, i) => Array.from(s.slice(i + 1, i + 17)).join('');
  const _isQty = (p, n, pp, s, i) => (has(WEI_NUM_NEXT, n) || (has('-−－负', n) && has(WEI_NUM_NEXT, s[i + 2] || ''))) && !has(WEI4_PREV + '是们', p) && p !== '';
  const _qtyLoose = (p) => !has('分改定称列升降增减成作评设划译选', p);
  const _qtyTail = (s, i) => s.slice(i + 1, i + 40).join('');
  // 主要为·则为 뒤 절이 분류 명사로 끝나도 이런 동사가 있으면 "~해 주다"(wèi)다
  const WEI_DO = /提供|服务|送|设|做|办(?!事)|看|解决|处理|铺|带|创|开|举|(?:^|[^工])作/;
  const WEI_NOUN = /(?:发言人|费|林|环境|色|铼|籍|单位|公司|人士|问题|机关|行为|办事处|群体|项目|气候|连锁店|苏州|侄子|儿子|总供给量|区|路|岩|葬)$/;
  const _weiClause = (s, i) => s.slice(i + 1, i + 30).join('').split(/[，。；：！？,.;:!?（()）]/)[0];
  const _weiLead = (s, i) => (s[i - 1] === '要' && s[i - 2] === '主') || s[i - 1] === '则' || (s[i - 1] === '分' && s[i - 2] === '部');
  const _weiWhat = (s, i) => s[i + 1] === '何' && !has('不要', s[i + 2] || '') && /(?:结果|目的)$/.test(s.slice(Math.max(0, i - 2), i).join(''));
  // 为 + 대상 + 해 주는 동사(银行为企业提供贷款): 为 앞 글자나 앞의 以·수량만 보고 wéi로 정하기 전에 본다.
  // 대상은 끝없는 명사라 묻지 않고 "~이다·~로 삼다"가 되는 꼴을 뺀다 — 앞이 결과 동사(改造为)나 A를 B로 보는 틀(视…为), 뒤가 역할 명사(以班级为单位)나 곧바로 동사구(转化为能带来…的产品)
  const WEI_FOR_DO = /^([^，。；：！？,.;:!?为]{1,24}?)(?:提供|带来|创造(?![力性])|奠定|打下|注入|增添|赢得|作出|做出|争取|开辟|铺平|扫清|营造|筹[集款资钱]|募集|辩护|发声|效力|着想|买单|埋单|节省|[作做]贡献|贡献(?=[一-鿿0-9])|加油(?!站|机|卡))(?!的|之|者|方(?!便)|商(?!业|机|品))(了?)/;
  const WEI_ROLE = /^(?:基础|基准|依据|根据|前提|核心|中心|重点|目标|目的|宗旨|导向|主|辅|例|首|单位|平台|载体|媒介|手段|工具|动力|支撑|引擎|驱动|纽带|桥梁|契机|背景|代表|主题|内容|对象|标准|标志|原则|特色|特征|特点|抓手|突破口|原料|燃料|能源|荣|傲|食|由|[名生](?![一-鿿])|界|零(?![售件部])|准|起点|代价|条件|理由|借口|模板|样板|榜样|蓝本|参照|参考|指导|指引|己任)/;
  const WEI_RESULT = /(?:定义|成长|[成称认作做视改变转换化选评定列设聘任命译尊封升降归类分划建造编制订立解释理喻誉判断指传示现当即乃系名扮拜推举沦演展发排合并组塑培养训练修缩扩述象同互])$/;
  // 결과 동사와 끝 글자만 같은 명사·부사(银行·现代化·分类·竞选). 发展·建设처럼 "~으로 발전하다·짓다"도 되는 말은 WEI_EITHER에 두고 뒤에 了가 있을 때만(发展为居民带来了) 받는다
  const WEI_NOT_RESULT = /(?:(?:现代|全球|工业|数字|信息|城市|城镇|一体|自动|市场|产业|多元|私有|自由|民主|文|变)化|分类|竞选|大选|改选|合作|工作|创作|运作|操作|写作|动作|著作|协定|决定|稳定|一定|肯定|必定|特定|充分|部分|十分|成分|积分|谈判|裁判|启示|发现|出现|实现|主任|连任|责任|信任|前任|现任|历任|继任|生命|革命|使命|机制|体制|控制|限制|签订|独立|中立|对立|关系|体系|联系|教养|营养|了解|和解|适合|主动|政变|共同|一同|陪同|合同|会同|相互)$/;
  const WEI_EITHER = /(?:发展|扩展|进展|建设|开发|建立|设立|成立|创立|组建|改造|制造|建造|创造|改变|转变|变革|转型|组合|结合|联合|整合|规定|计划|规划|表现|体现|培训|修订|编制|推举)$/;
  // 以 A 为 B의 B(基地·词根·交换)는 끝이 없어, A가 방식을 나타내는 말일 때만(以优惠利率为美国提供融资) 以와 为를 따로 본다. 可以·以及·以便 등은 이 틀이 아니다
  const WEI_YI_FRAME = /(?:^|[^可所难予得足加])以(?!及|便|来|往|后|前|上|下|内|外|至|致|免|避免|求|使|色列|其)[^为]{1,18}$/;
  const WEI_YI_MANNER = /(?:来|方式|形式|手段|途径|方法|名义|身份|姿态|态度|精神|风格|行动|速度|价格?|利率|成本|代价|剂量|收入|资金|成绩|业绩|安全稳定)$/;
  const WEI_PAIRS = ['“”', '「」', '『』', '（）', '()', '《》', '‘’'];
  function _weiForDo(s, i) {
    const m = WEI_FOR_DO.exec(s.slice(i + 1, i + 32).join(''));
    if (!m) return false;
    const target = m[1].trim();
    if (!target || WEI_ROLE.test(target) || /^(?:[的能可会要应须不向给被]|所(?![在有需谓])|以(?!色列)|地(?![区方球铁]))|(?:[的所能可以]|能够|(?:^|[^社员协大议机晚])会)$/.test(target)) return false;
    if (/\s[他她它我你这那]/.test(target)) return false; // 자막처럼 띄어쓰기로 절이 나뉜 글: 大多为志愿者 他们…
    // 동사가 따옴표·괄호 안에 갇혔으면(意思为“争取…”·（面积为4万平方米）将提供) 이 为의 동사가 아니다
    if (WEI_PAIRS.some((q) => target.split(q[0]).length !== target.split(q[1]).length)) return false;
    // 承包商为三名客户提供服务的公司。·为3家提供24小时服务的医院之一: 수량·범위로 시작해 절이 "…的+기관"으로 끝나면 "~이다"다
    const clause = s.slice(i + 1, i + 60).join('').split(/[，。；：！？,.;:!?]/)[0];
    if (has(WEI_NUM_NEXT + '全首唯第', target[0]) && /的(?:学校|医院|企业|机构|公司|高校|单位|城市|国家|地区|平台|项目|银行|景区)(?:之一)?$/.test(clause)) return false;
    const before = s.slice(Math.max(0, i - 20), i).join('').split(/[，。；：！？,.;:!?]/).pop().trimEnd();
    if (/(?:已经?|将|需要?|必须|可以|应该|能够?|想|愿意?|继续|正在|不断|[^社员协大议机晚]会)$/.test(before)) return true; // 부사·조동사 뒤는 전치사 자리다
    if (/[^重忽电轻]视[^，。]{1,14}$/.test(' ' + before)) return false;
    if (WEI_YI_FRAME.test(before) && !WEI_YI_MANNER.test(before) && !/^(?:自己|自身|[我你他她它其此])/.test(target)) return false;
    if (/人$/.test(before) && /^(?:灾难|灾害|因素|错误|失误|原因|破坏|干扰|操纵|抬高|压低|制造)/.test(target)) return false; // 人为灾难
    if (/[称喻誉尊奉封][^的]{1,10}$|(?:选(?![举择民手])|任命|聘请?|推举|委任)[^的中后时前]{1,6}$/.test(before) && !WEI_NOT_RESULT.test(before)) return false;
    return !WEI_RESULT.test(before) || WEI_NOT_RESULT.test(before) || (!!m[2] && WEI_EITHER.test(before));
  }
  function _weiBelow(p, n, pp, s, i) {
    const row = WEI_ROWS.slice(WEI_ROWS.findIndex((r) => r.id === '为+대상+해 주다') + 1).find((r) => r.when(p, n, pp, s, i));
    return row && row.read;
  }
  const WEI_ROWS = [
    // ── pinyin-pro 비교: 为
    // 主要为针叶林·则为关注组的发言人: 절이 분류·구성 명사로 끝나고 "~해 주다" 동사가 없을 때
    { id: '主要为+명사', read: 'wei2', when: (p, n, pp, s, i) => _weiLead(s, i) && WEI_NOUN.test(_weiClause(s, i)) && !WEI_DO.test(_weiClause(s, i)) },
    // 结果为何·目的为何(무엇인가): 为何(왜)가 아니다
    { id: '结果为何', read: 'wei2', when: (p, n, pp, s, i) => _weiWhat(s, i) },
    // 사람 이름 蒋为文, 관직에 임명
    { id: '蒋为文·富为都御史', read: 'wei2', when: (p, n, pp, s, i) => (p === '蒋' && n === '文') || (n === '都' && s[i + 2] === '御') },
    // 为基层减负·为人民群众服务·吃亏为百姓: 대상을 위해
    { id: '为群众服务·基层减负', read: 'wei4', when: (p, n, pp, s, i) => /^为(?:基层(?:减负|解)|(?:人民)?群众(?:服务|办|说事|排忧|解难|谋))/.test(s.slice(i, i + 10).join('')) || (n === '百' && s[i + 2] === '姓' && has('亏苦忙', p)) },
    // 试图为自己辩护·尝试为现象分类: 뒤가 하려는 행동이라 wèi
    { id: '尝试·试图+为', read: 'wei4', when: (p, n, pp, s, i) => /(?:尝试|嘗試|试图|試圖)$/.test(s.slice(Math.max(0, i - 2), i).join('')) && n !== '王' },
    // 为荣耀！·为胜利！ 같은 구호는 wèi. 为世间未有之书！(감탄의 wéi)는 之·语气词로 거른다
    { id: '구호 为X！', read: 'wei4', when: (p, n, pp, s, i) => (i === 0 || /[，。！？；：“”"「」,.!?;:]/.test(s[i - 1])) && /^为[^，。；！？,.;!?之的也哉矣乎]{2,4}[！!]/.test(s.slice(i, i + 6).join('')) },
    // 专门设计为都市巷战的部队(~를 위해 설계). 设计为圆形·一体式처럼 모양을 말하면 "~으로 설계"라 점수표에 맡긴다
    { id: '专门设计为', read: 'wei4', when: (p, n, pp, s, i) => /专门设计$/.test(s.slice(Math.max(0, i - 4), i).join('')) && !/^为[^，。；！？,.;!?]{0,10}?(?:形|型|式|状|款)/.test(s.slice(i, i + 12).join('')) },
    // 为他人所重视·为情所困(~에게 …되다): wéi. 为民所用·所系·所谋는 표어라 wèi로 두고, 研究所·派出所의 所와 为制作它所用到的(~하려고)는 뺀다
    { id: '피동 为X所Y', read: 'wei2', when: (p, n, pp, s, i) => {
      const passive = /^([^，。、；：！？,.;:!?所为]{1,14})所(?:吸引|重视|喜爱|熟知|熟悉|知晓|认可|认同|取代|控制|利用|迷惑|打动|动摇|困扰|左右|束缚|不齿|不容|采用|使用|推崇|看重|青睐|信服|折服|震撼|感动|接受|用(?!到)|困|迫|害|败)/.exec(s.slice(i + 1, i + 22).join(''));
      return passive && passive[1] !== '民' && !/(?:究|出|场|厕|住|诊|务|待|守)$/.test(passive[1]);
    } },
    // 攻心为上·均匀为上(~이 낫다)
    { id: '为上', read: 'wei2', when: (p, n, pp, s, i) => n === '上' && !isHan(s[i + 2] || '') },
    // 為甚麼(=为什么)
    { id: '为甚么', read: 'wei4', when: (p, n, pp, s, i) => n === '甚' && s[i + 2] === '么' },
    // 为啥(=为什么). 改为啥·称为啥는 wéi
    { id: '为啥', read: 'wei4', when: (p, n, pp, s, i) => n === '啥' && !has('改称叫变换视设定列评选命更升转化分作成认以', p) },
    // 为名人立像·为他作传·为灾区捐款은 늘 wèi. 규칙으로 정해 두어야 점수표가 안 뒤집는다
    { id: '为…立像·作传·捐款', read: 'wei4', when: (p, n, pp, s, i) => /^为[^，。；！？,.;!?]{1,8}(?:立像|立传|作传|捐款|捐物|捐赠)/.test(s.slice(i, i + 13).join('')) },
    // 非营利为目的(以 생략)·收为养子·位于台北市，为…·《日报》为全国…最: "~이다·~로 삼다" wéi. 말뭉치 반례 없음
    { id: '目的·收为', read: 'wei2', when: (p, n, pp, s, i) => (n === '目' && s[i + 2] === '的' && s[i + 3] !== '地') || (p === '收' && !has('什何谁', n)) },
    // 位于X，为游客提供…·为你献上(wèi)는 제외
    { id: '位于X，为…', read: 'wei2', when: (p, n, pp, s, i) => s[i - 1] === '，' && /位于[^，。；！？]{1,25}$/.test(s.slice(Math.max(0, i - 30), i - 1).join('')) && !has(WEI4_NEXT, n) && !has('你您他她它们游', n) && !/^[^，。；！？]{0,16}?(?:提供|服务|着想|献上|带来|造福|增进|促进|让|使|便于)/.test(s.slice(i + 1, i + 22).join('')) },
    { id: '》为全国…最', read: 'wei2', when: (p, n, pp, s, i) => p === '》' && /^为(?:全[国省市球]|世界|国内)[^，。；！？]{0,6}?(?:最|首|第一|唯一)/.test(s.slice(i, i + 12).join('')) },
    // 照片为受访者提供。: 사진·영상 설명의 제공자는 출처(~이다). 资料为考生提供。·午餐为学生提供。처럼 다른 명사는 아래 줄들이 가른다
    { id: '照片为…提供。', read: 'wei2', when: (p, n, pp, s, i) => /(?:照片|图片|配图|供图|截图|视频)均?$/.test(s.slice(Math.max(0, i - 3), i).join('')) && /^为[^，。；：！？,.;:!?为]{1,16}?提供(?=[，。；）)]|$)/.test(s.slice(i, i + 24).join('')) },
    // 银行为企业提供贷款·不仅仅为农民带来好处: 아래 줄들은 为 앞 글자(行·仅·类·别)나 以·수량만 보고 wéi로 정한다.
    // 아래 줄이 이미 wèi로 읽는 자리는 그 줄에 둔다(밑줄 판정과 줄마다의 시험이 그대로 남는다)
    { id: '为+대상+해 주다', read: 'wei4', when: (p, n, pp, s, i) => _weiForDo(s, i) && _weiBelow(p, n, pp, s, i) !== 'wei4' },
    // 分别为A和B(~이다)는 wéi. 为 뒤 같은 절에 了·着·过가 있으면 동작이 있다는 뜻이라 "각각 ~를 위해" wèi(妈妈分别为每个人做了一份早餐). 사람·동사 목록으로 가르면 목록 밖 꼴이 새서 절 안 동작 표지로 본다. 分别为3.5%和2.1%·分别为张三和李四는 wéi
    { id: '分别为+동작(wèi)', read: 'wei4', when: (p, n, pp, s, i) => p === '别' && pp === '分' && (/了|着|(?:^|[^通超经路])过/.test(/^[^，。；！？,.;!?]*/.exec(s.slice(i + 1, i + 40).join(''))[0]) || /^[两三四五六七八九十几各每]{1,2}[个位名家间][^，。；！？、和与及]{1,6}?(?:打工|效力|服务|着想|准备|提供)/.test(s.slice(i + 1, i + 18).join(''))) },
    { id: '分别为(wéi)', read: 'wei2', when: (p, n, pp, s, i) => p === '别' && pp === '分' },
    // 天下为公
    { id: '天下为公', read: 'wei2', when: (p, n, pp, s, i) => pp === '天' && p === '下' && n === '公' },
    // 为难民们提供食品: 为 + 难民
    { id: '为难民', read: 'wei4', when: (p, n, pp, s, i) => n === '难' && s[i + 2] === '民' },
    // 检测结果为阴性·修正后的数据为萎缩5.7%(~이다)
    { id: '结果为阴性·数据为萎缩', read: 'wei2', when: (p, n, pp, s, i) => (has('果测', p) && /^[阴阳]性(?=的|[，。；！？,.;!?]|$)/.test(s.slice(i + 1, i + 4).join(''))) || (has('据值', p) && /^(?:增长|萎缩|下降|上升|衰退)(?:了|约)?(?:百分之)?[0-9０-９]/.test(s.slice(i + 1, i + 10).join(''))) },
    // 为国争光
    { id: '为国争光', read: 'wei4', when: (p, n, pp, s, i) => /^.(?:国争光|國爭光)/.test(s.slice(i, i + 4).join('')) },
    // 절 첫머리 为避免·为确保…는 "~하기 위해". 앞 절의 以를 보는 아래 wéi 판정보다 먼저 본다
    { id: '절 첫머리 为避免', read: 'wei4', when: (p, n, pp, s, i) => (i === 0 || /[，。；：！？,.;:!?]/.test(s[i - 1])) && /^(?:避免|防止|确保|確保|保证|保證|实现|實現|满足|滿足|适应|適應|解决|解決)/.test(s.slice(i + 1, i + 3).join('')) },
    // 当选为“X”提供了契机(당선된 일이 X에 계기를 주었다): 当选为 뒤가 직함이 아니다
    { id: '当选为“X”提供', read: 'wei4', when: (p, n, pp, s, i) => p === '选' && pp === '当' && /^为[“"「][^”"」]{1,24}[”"」](?:提供|带来|创造|注入|奠定)/.test(s.slice(i, i + 32).join('')) },
    // 一家人为生计奔波(wèi): 앞의 人이 아래 wéi 조건에 걸린다. 以打鱼为生计来源는 wéi
    { id: '为生计', read: 'wei4', when: (p, n, pp, s, i) => n === '生' && has('计活意', s[i + 2] || '') && s.slice(Math.max(0, i - 6), i).indexOf('以') < 0 },
    // 交通为实业之母(~이 되다)
    { id: '之母', read: 'wei2', when: (p, n, pp, s, i) => /^[^，。、；：！？的]{1,6}之母/.test(s.slice(i + 1, i + 10).join('')) },
    // 提拔为主管. 提拔为民办实事的干部는 wèi
    { id: '提拔为', read: 'wei2', when: (p, n, pp, s, i) => /提拔[^，。,、；：为]{0,10}$/.test(s.slice(Math.max(0, i - 13), i).join('')) && !has('民人国了自', n) },
    { id: '现为·额为·宣布为·任命…为', read: 'wei2', when: (p, n, pp, s, i) => n !== '了' && ((p === '现' && !has('实出体展呈表发浮闪重再涌', pp) && !has('大各您广进规你我他她其此之', n) && !/^[^，。,.；！？]{0,12}?(?:做事|打工|效力|干活|工作(?!人员|者|室|站|组)|服务(?!员|器|中心|业|商|区|站|公司))/.test(s.slice(i + 1, i + 20).join(''))) || (p === '额' && !has('全足', pp)) || (p === '布' && pp === '宣' && s[i - 3] === '被') || /任命[^，。,、；]{1,15}$/.test(s.slice(Math.max(0, i - 18), i).join(''))) },
    // 人类社会多为自给自足: 社会의 会를 조동사로 보지 않는다. 社会多为他人着想은 wèi
    { id: '社会多为', read: 'wei2', when: (p, n, pp, s, i) => p === '多' && pp === '会' && s[i - 3] === '社' && !has(WEI4_NEXT, n) },
    // 能不为之所动(为…所 피동), 직함으로 절이 끝나는 某某为总指挥。(~이다). 为之所付出·为总统服务은 wèi
    { id: '为之所动·为总指挥', read: 'wei2', when: (p, n, pp, s, i) => /^为[之其]所动/.test(s.slice(i, i + 4).join('')) || /^为总(?:指挥|设计师|干事|工程师|经理)(?![一-鿿])/.test(s.slice(i, i + 6).join('')) },
    // 以昆虫为食·植物的种子为食: 절이 食에서 끝나면 "먹이로 삼다"
    { id: '为食', read: 'wei2', when: (p, n, pp, s, i) => n === '食' && p !== '好' && !isHan(s[i + 2] || '') },
    // 为政之道·为政以德(정치를 하다). 为政府는 wèi
    { id: '为政之道', read: 'wei2', when: (p, n, pp, s, i) => n === '政' && has('之以', s[i + 2] || '') },
    // 化为灰烬·化为现实·固体化为冰은 "~이 되다" wéi. 文化为·强化为民服务·宣化为처럼 化가 앞 낱말에 붙은 꼴은 앞 글자나 뒤 말로 가른다
    { id: '化为灰烬', read: 'wei2', when: (p, n, pp, s, i) => p === '化' && !has('文宣强优深绿美净亮硬软代', pp) && (/^(?:灰烬|现实|行动|乌有|泡影|火海|冰|龙|水(?!利|平|电|产|务)|一团|一片|自身|动力)/.test(s.slice(i + 1, i + 4).join('')) || (has('转内外神丑汉蜕幻', pp) && !/^(?:民|人民|什|了什)/.test(s.slice(i + 1, i + 3).join('')))) },
    // 为《楚砦村志》的编写提供材料: 书名 뒤 的 + 편찬·제작 동작 명사 + 提供·服务 같은 동사가 이어지면 수혜자 틀이라 wèi. 任务为《指南》的编写工作(~이다)·多为《红楼梦》等은 그대로 wéi
    { id: '为《书》的编写+提供', read: 'wei4', when: (p, n, pp, s, i) => n === '《' && /^《[^》]{1,20}》的(?:编写|编纂|编制|编辑|撰写|制作|创作|出版|拍摄|修订|整理)(?:提供|服务|出力|贡献|做出|作出|奠定)/.test(Array.from(s.slice(i + 1, i + 34)).join('')) },
    // 一半为女生·半数为境外输入: 비율 뒤 为 + 구분 말은 "~이다"
    { id: '一半为女生', read: 'wei2', when: (p, n, pp, s, i) => /(?:一半|半数|多数|大部分|其余|分之[一二三四五六七八九十百]+|[%％])(?:以上|左右)?$/.test(s.slice(Math.max(0, i - 8), i).join('')) && /^(?:女性|男性|女生|男生|境外|境内|本地|外地|国内|本科)(?![^，。；：！？,.;:!?]{0,6}(?:服务|考虑|提供|设计|打造))/.test(s.slice(i + 1, i + 12).join('')) },
    // 营业时间为早上6时。·保修期为一年，(~이다): 시간·기간 명사 뒤에 시각·기간이 오고 절이 끝날 때만. 第一时间为公司·花了七年时间为空军(wèi)은 앞이나 뒤에서 걸러진다
    { id: '时间·期限为', read: 'wei2', when: (p, n, pp, s, i) => /(?:时间|日期|期限|有效期|保修期|保质期|试用期|任期|工期|周期|借期|租期|刑期|账期)$/.test(s.slice(Math.max(0, i - 4), i).join('')) && !/(?:第一|长|大量|更多|一段|这段|些|点|花了?|抽|挤|省|腾)时间$/.test(s.slice(Math.max(0, i - 5), i).join('')) && WEI_TIME_END.test(s.slice(i + 1, i + 60).join('')) },
    // 修正为“高”·为历年首次·以某某为界·首府为普利茅斯(~이다·~로 삼다). 在首府为大家服务(wèi)는 在로 걸러진다
    { id: '修正为', read: 'wei2', when: (p, n, pp, s, i) => /(?:修正|修订|订正|更正)$/.test(s.slice(Math.max(0, i - 2), i).join('')) && n !== '了' },
    { id: '历年首次·为界', read: 'wei2', when: (p, n, pp, s, i) => /^(?:(?:历年|历史上|历史|全国|全球|世界|国内|该国)?首[次例]|界)(?=[，。；！？,.;!?]|$)/.test(s.slice(i + 1, i + 9).join('')) },
    { id: '首府为', read: 'wei2', when: (p, n, pp, s, i) => /首府$/.test(s.slice(Math.max(0, i - 2), i).join('')) && !/在[^，。；]{0,8}首府$/.test(s.slice(Math.max(0, i - 11), i).join('')) && /^[^，。；了的迎]{1,10}(?=[，。；]|$)/.test(s.slice(i + 1, i + 13).join('')) },
    // 설명문·법률문의 "~이다" 为. 꼴마다 좁게 잡는다 — 故为他·经常为大家처럼 wèi인 말이 같은 앞 글자로 시작한다
    { id: '故为X', read: 'wei2', when: (p, n, pp, s, i) => p === '故' && !has('缘事病身物典亡', pp) && !/起[见見]/.test(s.slice(i, i + 10).join('')) && /^为(?![了此之他她其纪])[^，。；！？,.;!?的]{1,8}(?=[，。；！？,.;!?]|$)/.test(s.slice(i, i + 11).join('')) },
    { id: '多为急性', read: 'wei2', when: (p, n, pp, s, i) => has('常多', p) && /^为(?:急|慢|良|恶|间歇|持续|一过|暂时|进行)性/.test(s.slice(i, i + 4).join('')) },
    // 为…的分界·界面·分支·表现。: 절이 명사로 끝나면 "~이다". 基础는 为X奠定·建立…的基础(wèi)가 많아 背后的基础만 받는다
    { id: '为…的分界·表现', read: 'wei2', when: (p, n, pp, s, i) => {
      const m = /^为([^，。；！？,.;!?了]{2,30}?)(?:的(?:主要|重要)?(?:分界|界面|分支|表现|表現|体现|體現)|背后的基础)(?=[，。；！？,.;!?]|$)/.exec(s.slice(i, i + 45).join(''));
      return !!m && !/^(?:自己|我|你|他|她)|奠|打造|提供|创造|构建|做出|作出|贡献|带来|帶來|奉上|献上/.test(m[1]);
    } },
    { id: '用X为燃料', read: 'wei2', when: (p, n, pp, s, i) => /^为(?:主要)?(?:燃料|原料|能源|载体|介质)(?=[，。；！？,.;!?]|$)/.test(s.slice(i, i + 6).join('')) && /(?:使用|采用|利用|(?:^|[^作应适费信有通])用)[^，。；！？,.;!?]{1,12}$/.test(s.slice(Math.max(0, i - 15), i).join('')) },
    // 蒸汽机（为外燃机）
    { id: '（为外燃机）', read: 'wei2', when: (p, n, pp, s, i) => has('（(', p) && /^为(?![了纪])[^，。；（()）]{0,7}(?:机|类|型|种|物|体|剂)[）)]/.test(s.slice(i, i + 11).join('')) },
    // 법률문: 使他人向自己为要约之行为·意思表示在后的为承诺
    { id: '为要约·为承诺', read: 'wei2', when: (p, n, pp, s, i) => /^为要约之/.test(s.slice(i, i + 4).join('')) || (p === '的' && /^为(?:要约|承诺)(?![一-鿿])/.test(s.slice(i, i + 4).join(''))) },
    { id: '合同为法律行为', read: 'wei2', when: (p, n, pp, s, i) => /(?:合同|协议|契约|遗嘱|赠与)$/.test(s.slice(Math.max(0, i - 2), i).join('')) && /^为(?:一种)?(?:双方|单方)?(?:民事)?法律行为(?!能)/.test(s.slice(i, i + 12).join('')) },
    { id: '方式为A、B', read: 'wei2', when: (p, n, pp, s, i) => /(?:方式|形式|途径)$/.test(s.slice(Math.max(0, i - 2), i).join('')) && /^为[^，。；！？,.;!?了]{1,10}、[^，。；！？,.;!?了]{1,12}(?=[，。；！？,.;!?]|$)/.test(s.slice(i, i + 26).join('')) && !/提供|带来|赢|节省|创造|开|打|服务|便/.test(s.slice(i, i + 26).join('').split(/[，。；]/)[0]) },
    { id: 'WEI_PER_PRICE', read: 'wei2', when: (p, n, pp, s, i) => WEI_PER_PRICE.test(s.slice(i + 1, i + 30).join('')) },
    // ，为2026赛季画上句点: 뒤에 画上 + 句号가 오면 "~에 마침표를 찍다"의 wèi(숫자 뒤 수치 서술 판정보다 먼저 본다)
    { id: '画上句点', read: 'wei4', when: (p, n, pp, s, i) => /^[^，。；！？,.;!?]{1,16}?画上(?:了)?(?:一个)?(?:圆满的?|完美的?)?句[号点]/.test(s.slice(i + 1, i + 26).join('')) },
    // 절 첫머리 为: ，为历史最高·为近十年来最低·为2003年以来最高的单月增幅(~이다)는 wéi — 最X 뒤 짧은 명사 하나에서 절이 끝날 때만.
    // 最X 뒤로 절이 길게 이어지면 为有史以来规模最大的救援行动筹集资金(wèi)일 수도 있어 wéi로 읽되 밑줄을 단다(_sideMark, 말뭉치는 이 꼴도 wéi가 많다). ，为100余名群众提供服务·为十四五规划…奠定基础처럼
    // 같은 절에 수혜 동사가 오면 wèi — 단 절이 之一로 끝나거나(为3家提供24小时服务的医院之一) 为 뒤가 首·唯一·第면 "~이다"라 그대로 둔다 — 的로 가르면 换上新的床上用品·提供免费的午餐 같은 목적어 수식까지 막힌다. 동사 목록은 잡히는 만큼만, 나머지는 밑줄(_sideMark)이 받친다
    // 上海为中国最大的城市之一(~이다): 주어 바로 뒤는 최상급 꼴의 ~之一로 절이 끝나고 해 주는 동사가 없을 때만. 为中国最大的公司之一工作는 뒤가 이어진다
    { id: '为…最X之一', read: 'wei2', when: (p, n, pp, s, i) => isHan(p) && !has('因认作成行以称视', p) && /^(?:(?:全[国省市球]|世界|中国)[^，。；！？,.;!?]{0,4}?)?(?:最|[一二三四五六七八九十]+大|重点|著名|知名|主要|重要)(?:(?![提供服务设计打造做买写])[^，。；！？,.;!?]){0,24}之一(?=[，。；！？,.;!?”）)]|$)/.test(s.slice(i + 1, i + 34).join('')) },
    // 为有史以来规模最大的救援行动筹集资金: 모금 대상이 최X여도 "~를 위해"
    { id: '절 첫머리+筹集资金', read: 'wei4', when: (p, n, pp, s, i) => {
      const after = s.slice(i + 1, i + 30).join('');
      return i > 0 && !isHan(s[i - 1]) && /^[^，。；！？,.;!?]{0,30}?(?:筹集|募集|募捐)(?:到|了)?(?:资金|善款|经费|款项)(?![^，。；！？,.;!?]{0,6}(?:纪录|记录|之最))/.test(after);
    } },
    { id: '절 첫머리+WEI_RECORD', read: 'wei2', when: (p, n, pp, s, i) => {
      const after = s.slice(i + 1, i + 30).join('');
      return i > 0 && !isHan(s[i - 1]) && WEI_RECORD.test(after);
    } },
    // ，为近五年来首次突破 · 为全省3家…的医院之一 · 为全国首个…的学校: 절이 명사로 끝나면 "~이다"
    { id: '절 첫머리+近年来首次', read: 'wei2', when: (p, n, pp, s, i) => {
      const after = s.slice(i + 1, i + 30).join('');
      return i > 0 && !isHan(s[i - 1]) && /^(?:近[^，。；！？,.;!?]{0,6}年来?|[^，。；！？,.;!?]{1,12}以来)首次[^，。；！？,.;!?的]{0,8}(?=[，。；！？,.;!?”）)]|$)/.test(after);
    } },
    { id: '절 첫머리+全国…之一', read: 'wei2', when: (p, n, pp, s, i) => {
      const after = s.slice(i + 1, i + 30).join('');
      return i > 0 && !isHan(s[i - 1]) && /^(?:全[国省市球]|首|唯一|第|[一二三四五六七八九十两0-9０-９])[^，。；！？,.;!?]{0,30}之一(?=[，。；！？,.;!?”）)]|$)/.test(after);
    } },
    { id: '절 첫머리+首个…的학교', read: 'wei2', when: (p, n, pp, s, i) => {
      const after = s.slice(i + 1, i + 30).join('');
      return i > 0 && !isHan(s[i - 1]) && /^(?:全国|全省|全市|全球|世界)?(?:首|唯一|第一)[个家座所][^，。；！？,.;!?]{1,24}的(?:学校|医院|企业|机构|公司|高校|单位|城市|国家|地区|平台|项目|银行|景区)(?=[，。；！？,.;!?”）)]|$)/.test(after);
    } },
    // ，为中国七大古都之一·为世界上最快商用铁路记录(~이다). 为世界最大市场提供…(wèi)는 절 끝이 之一·记录가 아니다
    { id: '절 첫머리+…之一·记录', read: 'wei2', when: (p, n, pp, s, i) => {
      const after = s.slice(i + 1, i + 30).join('');
      return i > 0 && !isHan(s[i - 1]) && /^(?:(?![提供服务奉献贡])[^，。；！？,.;!?]){1,24}?(?:之一|之最|记录|纪录)(?:[，。；！？,.;!?”）)]|$)/.test(after) && /之一|最/.test(after.split(/[，。；！？,.;!?]/)[0]);
    } },
    { id: '절 첫머리+수치+해 주는 동사', read: 'wei4', when: (p, n, pp, s, i) => {
      const after = s.slice(i + 1, i + 30).join('');
      const asOne = /^[^，。；！？,.;!?]*之一/.test(after) || /^(?:首|唯一|第)/.test(after);
      return i > 0 && !isHan(s[i - 1]) && has(WEI_NUM_NEXT, n) && !asOne && /^[^，。；！？,.;!?]{1,20}?(?:提供|奠定|做出|作出|颁奖|颁发|送行|送去|送上|捐赠|捐献|发放|换上|办理|解决|带来|创造|赢得|争取|修缮|开展|举办)/.test(after);
    } },
    // 位居为全省第一·为全国首位(~이다): 全省·全国 + 第一·首位·之最 뒤에서 절이 끝나면 wéi
    { id: '全省第一', read: 'wei2', when: (p, n, pp, s, i) => /^全(?:省|国|市|区|县|球|世界|州|港|澳|台)(?:第一|首位|之最|前列|最高|最低|最多|最大)(?:[，。；！？,.;!?”）)]|$)/.test(s.slice(i + 1, i + 9).join('')) },
    // 为我所用·为其所用 피동·"~이 되다" wéi (为他所在公司服务는 wèi라 所用만)
    { id: '为我所用', read: 'wei2', when: (p, n, pp, s, i) => /^[我他你她其]所用/.test(s.slice(i + 1, i + 4).join('')) },
    // 仅为普通呼…(~일 뿐). 仅为你·仅为了·不仅为A…(A를 위해)는 wèi
    { id: '仅为', read: 'wei2', when: (p, n, pp, s, i) => p === '仅' && pp !== '不' && !has(WEI4_NEXT + '人大自', n) },
    // ~로 삼다·~이다의 wéi 두 꼴만: 以…为背景·基础·目标(以 뒤에서 절 부호 전까지 — 、·等이 끼어도 같은 절), 为不实·虚假(信息) + 절 끝(앞이 따옴표여도). 为博取关注·为群众办实事는 뒤가 달라 wèi
    { id: '以…为(WEI2_YI_NEXT)', read: 'wei2', when: (p, n, pp, s, i) => WEI2_YI_NEXT.test(Array.from(s.slice(i + 1, i + 5)).join('')) && /以[^，。；：！？,.;:!?]{0,24}$/.test(s.slice(Math.max(0, i - 26), i).join('')) },
    // 以习近平…思想为指导(공문서 머리말)는 이름이 길어 以를 더 멀리서 찾는다. 指导·引领은 뒤가 끝·思想일 때만 — 为指导各地做好工作，特制定本指南의 为는 wèi
    { id: '以…为指导(긴 以)', read: 'wei2', when: (p, n, pp, s, i) => /^(?:(?:指导|引领|遵循|准则)(?=[，。；、：！？）)”"]|思想|方针|原则|$)|出发点|方向(?!盘)|基准)/.test(Array.from(s.slice(i + 1, i + 5)).join('')) && /以[^，。；：！？,.;:!?]{0,48}$/.test(s.slice(Math.max(0, i - 50), i).join('')) },
    { id: '以…为(afterWei)', read: 'wei2', when: (p, n, pp, s, i) => {
      const afterWei = Array.from(s.slice(i + 1, i + 5)).join('');
      return (WEI2_YI_ANY.test(afterWei) || WEI2_YI_END.test(afterWei)) && /(?:^|[^可所难])以[^，。；：！？,.;:!?]{1,48}$/.test(s.slice(Math.max(0, i - 50), i).join(''));
    } },
    // 预防为先·考试为辅: 以가 없어도 "~으로 삼다". 为先帝·为辅导는 뒤에 글자가 이어진다
    { id: '为先·为辅', read: 'wei2', when: (p, n, pp, s, i) => p !== '' && /^[先辅](?=[的，。；、：！？）)”"]|$)/.test(Array.from(s.slice(i + 1, i + 3)).join('')) },
    // 以优异成绩为党的生日献礼: 为 뒤가 받는 쪽이면 wèi. 以此作品为献礼(~으로 삼다)는 대상이 없다
    { id: '为…献礼', read: 'wei4', when: (p, n, pp, s, i) => /^(?:党|祖国|新中国|建党|国庆|校庆|[^，。；！？,.;!?]{0,10}?(?:生日|华诞|诞辰|周年))[^，。；！？,.;!?]{0,12}?献礼/.test(s.slice(i + 1, i + 30).join('')) },
    { id: '为不实·虚假', read: 'wei2', when: (p, n, pp, s, i) => /^(?:不实|虚假)(?:信息|消息|视频|内容|言论|新闻|传言)?(?![一-鿿])/.test(Array.from(s.slice(i + 1, i + 8)).join('')) },
    // 以实际行动为群众办实事: 以…为 틀이어도 为 뒤가 수혜자 + 동사면 "~를 위해"
    { id: '为群众+동사', read: 'wei4', when: (p, n, pp, s, i) => /^(?:(?:群众|大家|孩子|客户|顾客|用户|百姓|市民|患者|员工|公众)[一-鿿]|在场|名人(?:服务|提供)|(?:代表|老人|学员|乘客|旅客)们)/.test(Array.from(s.slice(i + 1, i + 5)).join('')) },
    // 主要任务为《指南》的编写工作·工作重点为《…》: 서술의 ~이다(공문서 흔한 꼴)
    { id: '任务为《》', read: 'wei2', when: (p, n, pp, s, i) => n === '《' && has('务作标的容点题', p) && has('任工目内重主标课', pp) },
    // 原因为A(원인은 A이다)는 wéi. 因为는 그대로
    // 主题为防治…: "주제는 ~이다". 以环保为主题为孩子们办展은 앞의 为가 가른다
    { id: '主题为', read: 'wei2', when: (p, n, pp, s, i) => p === '题' && pp === '主' && s[i - 3] !== '为' && !has('我你他她大各广其此', n) },
    { id: '原因为A', read: 'wei2', when: (p, n, pp, s, i) => p === '因' && pp === '原' && !has(WEI4_NEXT, n) },
    { id: '因为', read: 'wei4', when: (p, n, pp, s, i) => p === '因' },
    // 为人服务·为人民服务·为人类·为人工智能
    { id: '为人+…', read: 'wei4', when: (p, n, pp, s, i) => n === '人' && has(WEI_REN_WEI4, s[i + 2] || '') },
    // 为我所用·为你们所用(피동 "~에게 쓰이다")는 wéi. 为我所做的一切(~를 위해 한)는 所 뒤 동사가 달라 wèi, 为我们所有的人(모든 사람)은 所有 뒤에 말이 이어져 wèi
    { id: '我所用·所知·所控·所有', read: 'wei2', when: (p, n, pp, s, i) => /^[我你他她它人][们們]?所(?:[用知控]|有(?![一-鿿]))/.test(Array.from(s.slice(i + 1, i + 6)).join('')) },
    // 为所有的妇女(~를 위해). 为所有人所熟知·所接受(피동)는 뒤에 所가 또 나와 wéi. 为所欲为는 아래 wéi
    { id: '为所有+所(피동)', read: 'wei2', when: (p, n, pp, s, i) => n === '所' && s[i + 2] === '有' && s.slice(i + 3, i + 8).indexOf('所') >= 0 },
    { id: '为所有(wèi)', read: 'wei4', when: (p, n, pp, s, i) => n === '所' && s[i + 2] === '有' },
    // 以通江、巴中为中心(wéi). 为中心工作服务·为中心城区居民는 以가 없어 wèi
    { id: '以…为中心(wéi)', read: 'wei2', when: (p, n, pp, s, i) => n === '中' && s[i + 2] === '心' && /以[^，。！？,.!?；;]{0,14}$/.test(s.slice(Math.max(0, i - 16), i).join('')) },
    { id: '为中心(wèi)', read: 'wei4', when: (p, n, pp, s, i) => n === '中' && s[i + 2] === '心' },
    // 结拜为兄弟
    { id: '结拜为', read: 'wei2', when: (p, n, pp, s, i) => p === '拜' && pp === '结' },
    { id: '为+人所难止', read: 'wei2', when: (p, n, pp, s, i) => has('人所难止', n) },
    // 以身为荣·以…为例·娶她为妻。·不知道为好·为妙·蚂蚁为哥，小象为弟·钻石为底的湖. 为主人服务·为哥哥买는 뒤가 한자라 해당 없음
    { id: '荣耻·妻妾·例准·好妙', read: 'wei2', when: (p, n, pp, s, i) => (has('荣耻', n) && !has('耀誉幸光', s[i + 2] || '')) || (has('妻妾妃', n) && !isHan(s[i + 2] || '')) || (has('例准限主底', n) && (!isHan(s[i + 2] || '') || s[i + 2] === '的')) || (has('好妙哥弟', n) && !isHan(s[i + 2] || '')) },
    // 耳听为虚，眼见为实(성어): 뒤에 말이 이어져도 wéi
    { id: '耳听眼见为', read: 'wei2', when: (p, n, pp, s, i) => has('实虚凭', n) && ((p === '听' && pp === '耳') || (p === '见' && pp === '眼')) },
    // 不会为零·胜者为王·84%为男性(수치·서술의 为)
    { id: '为零·胜者为王·%为', read: 'wei2', when: (p, n, pp, s, i) => (n === '零' && !isHan(s[i + 2] || '')) || (n === '王' && p === '者') || has('%％', p) },
    // 视自己的孩子为…(视A为B)
    { id: '视A为B', read: 'wei2', when: (p, n, pp, s, i) => s.slice(Math.max(0, i - 8), i).indexOf('视') >= 0 && n !== '了' && !has(WEI4_NEXT, n) },
    // 人为什么
    { id: '成为什(wéi)', read: 'wei2', when: (p, n, pp, s, i) => n === '什' && has('成作认称视变', p) },
    { id: '为什么(wèi)', read: 'wei4', when: (p, n, pp, s, i) => n === '什' },
    // 人为了·人为什么·人为汤姆·人为自己. 그 밖(人为因素)은 아래 WEI2_PREV가 wéi
    { id: '人为了·人为什么', read: 'wei4', when: (p, n, pp, s, i) => p === '人' && has(WEI4_NEXT + '自们', n) },
    // 为官一任·为官清廉(벼슬하다)은 wéi. 为官员·为官兵·为官方·为官网·为官庄中学는 wèi
    { id: '为官', read: 'wei2', when: (p, n, pp, s, i) => n === '官' && p !== '华' && !has('员兵方网商二宦司署吏府军僚庄渡桥塘', s[i + 2] || '') },
    // 评估指标为合格后
    { id: '合格', read: 'wei2', when: (p, n, pp, s, i) => p !== '' && /^(?:不)?合格(?=后|时|的话|[，。；,.;]|$)/.test(s.slice(i + 1, i + 6).join('')) },
    // 10月至4月为干季
    { id: '干季', read: 'wei2', when: (p, n, pp, s, i) => /^[干雨旱湿]季(?:和[风雨]季)?(?=[，。；,.;）)]|$)/.test(s.slice(i + 1, i + 7).join('')) },
    // 改夷陵为西陵郡(고을 이름을 바꾸다)
    { id: '改…为…郡', read: 'wei2', when: (p, n, pp, s, i) => !has(WEI4_NEXT, n) && /改[^，。；！？,.;!?为]{1,12}$/.test(s.slice(Math.max(0, i - 14), i).join('')) && /^[^，。；：！？,.;:!?]{1,8}(?:府|路|州|郡|县|省|市|镇)(?=[，。；,.;）()”"]|$)/.test(s.slice(i + 1, i + 11).join('')) },
    // 以“忠诚”为本·以“土”为皇朝德运: 따옴표 때문에 以…为 틀 검사가 끊긴다
    // 以「太平」為該島命名은 wèi
    { id: '以“X”为', read: 'wei2', when: (p, n, pp, s, i) => !has(WEI4_NEXT, n) && /以[“「『‘][^“”「」『』‘’]{1,16}[”」』’]$/.test(s.slice(Math.max(0, i - 20), i).join('')) && !/^为[^，。；！？,.;!?]{0,8}?(?:命名|取名)/.test(s.slice(i, i + 12).join('')) },
    { id: '有为自', read: 'wei4', when: (p, n, pp, s, i) => p === '有' && n === '自' },
    { id: '可以为+값', read: 'wei2', when: (p, n, pp, s, i) => _canBeValue(s, i) },
    { id: '可以为', read: 'wei4', when: (p, n, pp, s, i) => p === '以' && pp === '可' },
    // 选为·晋升为·指定为·化为·表示为·奉之为: "~로 삼다·되다"는 wéi (一定为你·肯定为 같은 부사 定은 제외)
    { id: '选为·升为…', read: 'wei2', when: (p, n, pp, s, i) => has('选升命转示之', p) && !(p === '命' && !has('任被特委', pp)) && n !== '了' },
    // 确定은 동사라 一定 같은 부사와 다르다
    { id: '定为', read: 'wei2', when: (p, n, pp, s, i) => p === '定' && (!has('一肯否必决确', pp) || (pp === '确' && n !== '民' && !has(WEI4_NEXT, n))) },
    // 同为球拍运动(똑같이 ~이다). 一同为他庆祝·共同为…의 同은 부사라 wèi
    // 师生同为灾区捐款(함께 ~를 위해)
    { id: '同为', read: 'wei2', when: (p, n, pp, s, i) => p === '同' && !has('一共陪会连如协等不赞胡合', pp) && n !== '此' && !has(WEI4_NEXT, n)
      && !/^为[^，。；！？,.;!?]{0,8}?(?:捐|祝|庆|加油|努力|奋斗|服务|喝彩|祈|默哀|担忧|高兴|骄傲|鼓掌|欢呼|结集)/.test(s.slice(i, i + 16).join('')) },
    // 一度为军阀混战之地만: 一度为此苦恼·一度为生计发愁(~때문에)가 흔해 절이 자리 이름으로 끝날 때로 좁힌다
    { id: '一度为…之地', read: 'wei2', when: (p, n, pp, s, i) => p === '度' && pp === '一' && /^为[^，。；！？,.;!?]{0,20}(?:之地|中心|都城|首都|首府|治所)(?![一-鿿])/.test(s.slice(i, i + 28).join('')) },
    { id: '归类·分类为', read: 'wei2', when: (p, n, pp, s, i) => p === '类' && has('归分', pp) },
    // 细化为·简化为: '~로 바뀌다'의 wéi. 现代化为经济·数字化为企业처럼 일반 X化 뒤 为는 '~를 위해' wèi라 앞 글자를 이 몇 개로만 좁힌다
    { id: '细化为', read: 'wei2', when: (p, n, pp, s, i) => p === '化' && has('变转进演融蜕幻异分细简量深优', pp) },
    // 拆解为可量化的指标·分解为钻石(~로 나누다)
    { id: '拆解为', read: 'wei2', when: (p, n, pp, s, i) => p === '解' && has('拆分', pp) && !has(WEI4_NEXT, n) },
    // 尊孔子为至圣·封俺答汗为顺义王·是为江南开化之始·奇石为最多: "~로 받들다·봉하다·이다"의 wéi. 尊严为了·尊重生命为…는 尊 뒤 글자로 거른다
    { id: '尊…为·封…为王', read: 'wei2', when: (p, n, pp, s, i) => n !== '了' && !has(WEI4_NEXT, n) && (/尊(?![严重敬贵])[^，。；：！？,.;:!?的]{1,10}$/.test(_weiBefore(s, i)) || (/封[^，。；：！？,.;:!?]{1,9}$/.test(_weiBefore(s, i)) && /^[^，。；：！？,.;:!?的]{0,4}[王侯](?:[，。；、）”,.;]|妃|妻|$)/.test(_weiTail(s, i)))) },
    { id: '是为…之始', read: 'wei2', when: (p, n, pp, s, i) => p === '是' && /^[^，。；：！？,.;:!?了]{1,14}之(?:始|开端|滥觞)/.test(_weiTail(s, i)) },
    { id: '为最多', read: 'wei2', when: (p, n, pp, s, i) => /^最(?:多|高|大|好|佳|少|低)(?:[，。；！？,.;!?]|$)/.test(_weiTail(s, i)) },
    // 各自为战(各自为政는 단어)
    { id: '各自为战', read: 'wei2', when: (p, n, pp, s, i) => p === '自' && pp === '各' && n === '战' },
    // 译为·任为·聘为·诊断为·创设为·归为·存为·训练为·想象为·改造为·培养为·定义为·成长为·不愧为·合二为一: "~로 바꾸다·삼다"의 为(wéi). 为你·为了가 오면 "~를 위해"라 제외
    { id: '译为·任为…', read: 'wei2', when: (p, n, pp, s, i) => (has('译任断设调归存聘诊', p) || (p === '练' && pp === '训') || (p === '象' && pp === '想') || (p === '造' && has('改塑打', pp)) || (p === '养' && pp === '培') || (p === '义' && pp === '定') || (p === '长' && has('成生增', pp)) || (p === '愧' && pp === '不') || (p === '二' && n === '一' && pp === '合')) && !has(WEI4_NEXT, n) },
    // 封为·组建为·升级为·宣布为·被指为·被传为·归结为·转型为·扩大为·降低为 같은 "V + 为(~로 되다·삼다)"는 wéi. 为你·为了·为什么는 제외(WEI4_NEXT)
    { id: 'WEI2_VERB_BEFORE', read: 'wei2', when: (p, n, pp, s, i) => WEI2_VERB_BEFORE.test(s.slice(Math.max(0, i - 4), i).join('')) && !has(WEI4_NEXT, n) },
    { id: '_weiBecame', read: 'wei2', when: (p, n, pp, s, i) => !has(WEI4_NEXT, n) && _weiBecame(_weiBefore(s, i), _weiTail(s, i)) },
    // 从小镇发展为城市·把短片发展为电视剧: 무엇을 바꿨는지가 앞에 있으면 "~이 되다". 经济发展为改善民生提供…는 그 표지가 없다
    { id: '发展为', read: 'wei2', when: (p, n, pp, s, i) => !has(WEI4_NEXT, n) && !/^(?:民|人民)/.test(_weiTail(s, i)) && /(?:(?:由|从|把(?!握)|将)[^，。；！？,.;!?]{0,16}|开始|才)发展$/.test(_weiBefore(s, i)) },
    // 承认反对派为合法政府: 承认 A 为 B. 승인한 뒤 해 주는 일(承认他为公司付出很多)은 wèi
    { id: '承认A为B', read: 'wei2', when: (p, n, pp, s, i) => !has(WEI4_NEXT, n) && /承认[^，。；！？,.;!?的了是曾会在因]{1,12}$/.test(_weiBefore(s, i)) && !/^[^，。；！？,.;!?]{0,10}?(?:付出|服务|提供|做|工作|贡献)/.test(_weiTail(s, i)) },
    // 以实际行动为完善全球科技治理注入确定性: 以…为 틀이어도 为 뒤가 "~를 위해 이루려는 일"이고 같은 절에 해 주는 동사가 오면 wèi. 以此为基础提供…는 基가 삼는 대상이라 그대로 wéi
    { id: '_weiPurposeSure', read: 'wei4', when: (p, n, pp, s, i) => _weiPurposeSure(s, i) },
    // 实为"引流推销"·实为首例(실은 ~이다). 其实为了·确实为你·切实为基层·扎扎实实为…는 앞 글자나 뒤 글자로 뺀다
    { id: '实为', read: 'wei2', when: (p, n, pp, s, i) => p === '实' && !has('其确诚真老忠踏务现切扎落充结朴笃稳殷厚着实', pp) && !has(WEI4_NEXT, n) },
    // 收益为正为负(~이다)
    { id: '零为负', read: 'wei2', when: (p, n, pp, s, i) => /^[零正]为负/.test(s.slice(i + 1, i + 4).join('')) },
    // 净资产为零为负·为正为负(~이다). 为国为民(wèi)은 零·正이 아니다
    { id: '为正为负', read: 'wei2', when: (p, n, pp, s, i) => n === '负' && has('零正', p) && pp === '为' },
    { id: '_weiObjectFrame', read: 'wei2', when: (p, n, pp, s, i) => _weiObjectFrame(s, i, n) },
    // 称它为我的自由帮手: 称 뒤 대명사 + 为我的는 "~라 부르다"(为我 앞에서는 wèi로 볼 만하지만 的가 따라오면 이름 붙이는 틀)
    { id: '称…为', read: 'wei2', when: (p, n, pp, s, i) => _weiCallFrame(s, i) && (!has(WEI4_NEXT, n) || (has('我你他她它', n) && s[i + 2] === '的' && s.slice(Math.max(0, i - 3), i).indexOf('称') >= 0)) },
    // 互为补充·互为因果
    { id: '互为', read: 'wei2', when: (p, n, pp, s, i) => p === '互' && !has(WEI4_NEXT, n) },
    // 更新为电动货车(~로 바꾸다). 设备更新为企业带来·为用户提供(wèi)는 뒤에 수혜 동사가 온다
    { id: '更新为', read: 'wei2', when: (p, n, pp, s, i) => p === '新' && pp === '更' && !has(WEI4_NEXT, n) && !/^(?:用户|大家|广大)|^[^，。；：！？,.;:!?]{0,20}?(?:提供|带来|创造|打下|奠定|注入|赢得|开辟|增添|助力|推动|促进|拉动|赋能|服务|做)/.test(s.slice(i + 1, i + 24).join('')) },
    // 多为老年人·客户多为国家机关(대부분 ~이다)는 wéi. 为 + 수혜자 + 동사(多为你着想·平时多为学生考虑·多为领导出谋划策·会多为家人设想)는 wèi — 명사 목록이 아니라 뒤에 동사가 오는지로 가른다
    { id: '多为', read: 'wei2', when: (p, n, pp, s, i) => p === '多' && !has(WEI4_NEXT, n) && !has('会要应能该可更多', pp || '') && !/^[^，。；：！？,.;:!?]{1,5}?(?:考虑|着想|设想|服务|操心|出力|分忧|出谋|排忧|拾遗|解难|解决|提供|付出|奉献|贡献|争取|打算|发声)(?!人员|行业|业|中心|机构|岗位|质量|部门|单位|窗口|平台|站|队)/.test(Array.from(s.slice(i + 1, i + 12)).join('')) && !/^[^，。；：！？,.;:!?]{1,3}?[办做想]/.test(Array.from(s.slice(i + 1, i + 6)).join('')) },
    // 返回值为空·复杂度为O(n)·为负数처럼 为 뒤가 "값"(空·负수·영문 식)이고 절이 거기서 끝나면 서술의 wéi. 뒤에 한자가 이어지는 为Google工作는 wèi
    { id: '为空·为负数·为영문값', read: 'wei2', when: (p, n, pp, s, i) => (n === '空' && !isHan(s[i + 2] || '')) || (n === '负' && has('数值', s[i + 2] || '')) || (/[A-Za-z]/.test(n) && !has(WEI4_PREV + '是们', p) && /^[A-Za-z][A-Za-z0-9()（）.+*/^_-]*([，。；,.;!?！？]|$)/.test(s.slice(i + 1).join(''))) },
    // 为两国关系·为两岸 (比例为两成·为三个는 아래 수치 서술)
    { id: '为两国·为两岸', read: 'wei4', when: (p, n, pp, s, i) => has('两三', n) && has('国岸地方党', s[i + 2] || '') },
    // 气温为-3℃·为负5: 부호 뒤 수치도 수치 서술
    // 分为三类·定为5人처럼 동사에 붙은 为는 뒤가 이어져도 wéi가 분명하다
    { id: '수량+해 주는 일', read: 'wei4', when: (p, n, pp, s, i) => _isQty(p, n, pp, s, i) && _qtyLoose(p) && WEI_QTY_PURPOSE.test(_qtyTail(s, i)) },
    { id: '수량 서술', read: 'wei2', when: _isQty,
      onHit: (p, n, pp, s, i) => {
        if (!_qtyLoose(p) || WEI_QTY_END.test(_qtyTail(s, i))) return;
        if (!_openQty.has(s)) _openQty.set(s, new Set());
        _openQty.get(s).add(i);
      } },
    { id: '描述为·预计为·解释为', read: 'wei2', when: (p, n, pp, s, i) => (p === '述' && pp === '描') || (p === '计' && pp === '预') || (p === '释' && pp === '解') },
    // 主要表现为·体现为·显示为(~로 나타나다)
    { id: '表现为·显示为', read: 'wei2', when: (p, n, pp, s, i) => (p === '现' && has('表体呈', pp)) || (p === '示' && has('显表', pp)) },
    // 机器人为记者制作咖啡·工人为了(人为 단어가 가로채지 않게 WORD_BLOCK과 짝)
    { id: '机器人为', read: 'wei4', when: (p, n, pp, s, i) => p === '人' && has('器工客主友他', pp) && !has('因素的破坏干扰操', n) },
    // 合作为客户服务·工作为了生活(단어 작为는 WORD_BLOCK이 비켜 줘야 여기까지 온다)
    { id: '合作为', read: 'wei4', when: (p, n, pp, s, i) => p === '作' && isHeZuoWei4(s, i - 1) },
    // 新增为国家级·增为三倍(~가 되다)·（图为康恩贝…(사진 설명 첫머리). 试图为·企图为는 앞이 한자라 wèi 그대로
    { id: 'WEI2_PREV·增减降升·图为', read: 'wei2', when: (p, n, pp, s, i) => has(WEI2_PREV + '增减降升', p) || (p === '图' && !isHan(pp)) },
    // 知道·判断其为手机铃声: 其为 뒤가 그 정체(~이다). 其为此付出·其为国家做出는 ~를 위해
    { id: '知道其为', read: 'wei2', when: (p, n, pp, s, i) => p === '其' && n !== '此' && /(?:知道|判断|判定|认定|确认|鉴定|证实|断定)[，,]?其$/.test(s.slice(Math.max(0, i - 4), i).join(''))
      && !/^为(?:(?:家人|他人|别人|旁人|革命)(?=[一-鿿])(?![^，。；！？,.;!?]{0,8}的)|牟|泄愤|逃避|掩盖|了(?!解))/.test(s.slice(i, i + 14).join(''))
      && !/^为[^，。；！？,.;!?]{1,10}?(?:付出|做出|作出|服务|提供|效力|牺牲|操劳|而(?!非|不|有|且|已))/.test(s.slice(i, i + 16).join('')) },
    // 聘请陈律师为辩护人·任命他为总经理: 임명 동사 뒤 + 직함으로 절이 끝남. 聘请专家为村民讲课는 직함으로 안 끝난다
    { id: '聘请…为+직함', read: 'wei2', when: (p, n, pp, s, i) => !has('他她我你自', n) && /(?:聘请?|任命|委任|推举|选举)[^，。；！？,.;!?为]{1,14}$/.test(s.slice(Math.max(0, i - 16), i).join(''))
      && /^为[^，。；！？,.;!?的和向给对]{0,6}?(?:辩护人|代理人|顾问|经理|董事长|主任|总监|代表|委员|教授|院长|校长|部长|大使|发言人|负责人)(?=[，。；,.;]|$)/.test(s.slice(i, i + 14).join('')) },
    // 为通信提供条件·为儿童募款: 为 뒤 받는 쪽 + 주는 동사. 主要提供者·提供商은 ~이다, 以…为는 위 줄들이 먼저 가른다
    { id: '为X提供·募款', read: 'wei4', when: (p, n, pp, s, i) => /^为[^，。；：！？,.;:!?为]{1,16}?(?:提供(?![者方商])|募款|募集|募捐|保守(?:商业|个人)?秘密)/.test(s.slice(i, i + 24).join('')) && !/以[^，。；！？,.;!?]{0,24}$/.test(s.slice(Math.max(0, i - 26), i).join('')) },
    // 后为官员(나중에 ~가 되다). 以后为孩子·最后为了·然后为他는 아래 wèi
    { id: '后为', read: 'wei2', when: (p, n, pp, s, i) => p === '后' && !has('以最然之', pp) && !has(WEI4_NEXT, n) },
    { id: '기본 wèi', read: 'wei4', when: (p, n, pp, s, i) => p === '' || has(WEI4_PREV, p) || has(WEI4_NEXT, n) },
  ];

  const RULES = {
    '浑': (p, n) => (n === '沌' ? 'hun4' : undefined), // 浑沌 = 混沌
    '没': (p, n, pp, s, i) => (_floodOver(s, i) ? 'mo4' : undefined),
    '沒': (p, n, pp, s, i) => (_floodOver(s, i) ? 'mo4' : undefined),
    // 朝霞·朝晖(이름 李朝晖도)·朝辉는 아침 zhāo. 明朝|霞帔·唐朝|辉煌·两朝|辉映은 왕조
    '朝': (p, n, pp, s, i) => (_facingSun(s, i) ? 'chao2' : n === '晖' || (n === '霞' && s[i + 2] !== '帔') || (n === '辉' && !has('煌映光', s[i + 2] || '')) ? 'zhao1' : undefined),
    '神': (p, n, pp, s, i) => (_looksLivelySure(s, i) ? 'shen5' : undefined),
    // 동사 囤(쟁이다)은 tún. 곡식을 담는 둥구미(粮囤·米囤·囤里)만 dùn이라 사전 기본 읽기를 뒤집는다
    '囤': (p, n) => (has('粮米谷麦仓大', p) && !has('了着积货点些很几', n) || has('里尖底', n) ? 'dun4' : 'tun2'),
    '薄': (p, n, pp, s, i) => (n === '面' && has('皮饼团', s[i + 2] || '') ? 'bao2' : undefined), // 薄面(체면 bó)과 갈린다
    '手': (p, n, pp) => (p === '把' && (pp === '门' || pp === '车') ? 'shou5' : undefined), // 门把手上: 手上 때문에 门把手가 안 묶여도 손잡이
    '汗': (p, n, pp, s, i) => (p === '达' && pp === '格' ? 'han2' : undefined),
    '的': (p, n, pp, s, i) => _isObjectBiaodi(s, i) ? 'di4' : (p === '打' && !has('被挨敲拍抽', pp) && (has('去来回走', n) || (n === '起' && s[i + 2] === '步')) ? 'di1' : undefined),
    // 兴修水利·长兴(지명 Chángxīng). 增长兴趣·助长兴风은 앞말이 长을 가져가 뺀다
    '兴': (p, n, pp) => (n === '修' || (pp === '以' && p !== '为' && has('城业农村镇县国', n)) || (p === '而' && !isHan(n)) || (p === '长' && !has(ZHANG_PREV, pp) && !has('趣致奋风', n)) ? 'xing1' : undefined),
    '蒙': (p, n, pp) => ((p === '瞎' || (p === '别' && !has('特分区个类级告离识', pp))) && !has('蔽受古着上住在', n) ? 'meng1' : undefined), // 别蒙我·瞎蒙(속이다·찍다)
    '通': (p, n, pp, s, i) => (!has('电電道过過讯', n) && /[骂打说讲训吵闹][了他她我你]{0,3}一$/.test(s.slice(Math.max(0, i - 5), i).join('')) ? 'tong4' : undefined), // 骂了一通
    // 舍掉·舍去(버리다)는 shě. 宿舍掉了·鸡舍去年처럼 앞 글자와 건물 이름을 이루면 shè
    '舍': (p, n, pp, s, i) => (has('掉去', n) && !has('宿校房馆院农旅屋寒鸡猪牛羊马圈厩邻茅精田客三寝禽村', p) && !(n === '去' && /^年(?![终龄货轻味少代份])/.test(s[i + 2] + (s[i + 3] || '')))) || (n === '小' && s[i + 2] === '家') || (has('小大', n) && has('谋取求保顾', s[i + 2] || '') && !has('宿校房馆院农旅屋', p)) ? 'she3' : undefined, // 舍小家·舍小谋大. 宿舍小保安 같은 건물 뒤는 제외
    '哄': (p, n) => (p === '一' && n === '而' ? 'hong1' : undefined), // 一哄而上
    // 羊圈(우리). 圈里养了三头猪·把羊赶进圈里·鸡都关在圈里: 圈이 절 첫머리거나 进·在 뒤이고 같은 절에 가축이 있을 때. 朋友圈里·娱乐圈里는 앞 글자가 명사라 걸리지 않는다
    '圈': (p, n, pp, s, i) => (has('羊牛马', p) && (!isHan(n) || has('里内中', n)) || (has('里内中', n) && (!isHan(p) || has('进入出在到回关赶的', p)) && _livestockInClause(s, i)) ? 'juan4' : undefined),
    '担': (p, n, pp, s, i) => (p === '一' && has('水米柴煤粮谷', n) && s[i + 2] !== '果' ? 'dan4' : undefined), // 一担水
    '率': (p, n, pp, s, i) => (has('团兵众军舰部', n) && !has('队分门长', s[i + 2] || '') && !has('效汇比利概频机胜税息增成速功倍出折', p) || (!has('效汇比利概频机胜税息速功折', p) && pp + p !== '增长' && /^[^，。；、！？]{0,8}(?:代表团|考察团|访问团)/.test(s.slice(i + 1, i + 12).join(''))) ? 'shuai4' : undefined), // 率团访问·率中国企业家代表团. 效率·汇率 + 部分은 lǜ
    // 《自叙帖》·《怀素帖跋》(서첩)은 tiè. 《请帖》·《喜帖》는 tiě
    '帖': (p, n) => ((n === '》' || n === '跋') && !has('请喜招', p) ? 'tie4' : undefined),
    // 第三卷·出了五卷·卷一到卷三(책 권)은 juàn. 一卷纸·两卷胶带·卷起는 juǎn
    '卷': (p, n, pp, s, i) => {
      const before = s.slice(Math.max(0, i - 5), i).join('');
      // 《史记》卷四十九·卷二百十四: 책의 권수. 风卷一切·卷一张饼처럼 동사면 앞이 한자거나 수 뒤에 말이 이어진다
      const num = !isHan(p) && /^[一二三四五六七八九十百零〇○0-9０-９]+/.exec(s.slice(i + 1, i + 12).join(''));
      const after = num ? i + 1 + num[0].length : 0;
      if (num && (!isHan(s[after] || '') || has('到至和由是', s[after]) || (has('上下中', s[after]) && !isHan(s[after + 1] || '')))) return 'juan4';
      // 《枫林集》10卷·全书共30卷. 3卷胶带 같은 두루마리와 가르려고 책 표시(》·共·计)가 있을 때만
      if (/(?:[》〉」』]|[全共计])[0-9０-９一]+$/.test(before) && !isHan(n)) return 'juan4';
      // 附录一卷·正文十卷: 책의 한 부분을 세는 말이라 뒤에 말이 없으면 두루마리가 아니다
      if (/(?:附录|正文|目录|补遗)[一二三四五六七八九十0-9０-９]+$/.test(before) && !isHan(n)) return 'juan4';
      if (/[二三四五六七八九十0-9０-９]$/.test(before) && n === '出' && s[i + 2] === '版') return 'juan4';
      if (/第[一二三四五六七八九十百零两0-9０-９]+$/.test(before) && n !== '土') return 'juan4';
      if (/[二三四五六七八九十百两上下]$/.test(before) && (!isHan(n) || n === '本') && !/[地底楼]下$|[身马]上$/.test(before)) return 'juan4';
      if (has('一二三四五六七八九十', n) && (!isHan(p) || has('到和与及至', p)) && (!isHan(s[i + 2] || '') || has('到至和由是', s[i + 2]))) return 'juan4';
      return undefined;
    },
    // 坊传·坊间(항간에)은 fāng. 作坊·油坊 쪽(fáng)은 뒤에 传이 절 첫머리로 오지 않는다
    '坊': (p, n) => (!isHan(p) && n === '传' ? 'fang1' : undefined),
    '钉': (p, n, pp, s, i) => ((has('上在住了着好进牢死', n) && !has('图铁螺丝钢鞋道圆中眼', p)) || (has('”"', n) && s[i + 2] === '在') || (!isHan(n) && /(?:往|在)(?:哪|这|那)(?:儿|里)$/.test(s.slice(Math.max(0, i - 4), i).join(''))) ? 'ding4' : undefined), // 钉住·钉上·往哪儿钉(박다)
    '扒': (p, n) => (has('开出下着住', n) ? 'ba1' : undefined), // 扒开·扒着
    // 忒多·忒坏("너무" tuī). 差忒·阿尔忒弥斯·忒修斯는 tè
    '忒': (p, n) => (p !== '差' && has('多大小好贵长短热冷坏累', n) ? 'tui1' : undefined),
    // 《飞龙全传》·《甄嬛传》의 传은 전기(zhuàn). 流传·宣传·相传 같은 동사로 끝나는 제목만 chuán
    '传': (p, n) => (n === '》' && !has('流宣遗相言单秘祖失真家师谣承', p) ? 'zhuan4' : undefined),
    // 奔着目标·奔着问题去(~를 향해)는 bèn. 狂奔着·飞奔着, 목적어 없이 끝나거나(在草原上奔着。) 往·向·跑가 이어지는 奔着(달리다)는 bēn
    '奔': (p, n, pp, s, i) => (n === '着' && !has('狂飞疾急竞争私逃', p) && isHan(s[i + 2] || '') && !has('往向朝跑奔冲走', s[i + 2]) ? 'ben4' : undefined),
    // 西藏那曲·那曲地区(지명 Nàqū). 弹到那曲·那曲子은 "그 곡"(qǔ)이라 지명이 분명한 앞뒤가 있을 때만
    '曲': (p, n, pp, s, i) => (p === '那' && (s.slice(Math.max(0, i - 3), i - 1).join('') === '西藏' || /^(?:地区|市(?!场)|县)/.test(s.slice(i + 1, i + 3).join(''))) ? 'qu1' : undefined),
    // 宁死不降의 降은 항복(xiáng). 기본 읽기 jiàng
    '降': (p, n, pp, s, i) => (p === '不' && /(?:[宁寧誓]死|死也)$/.test(s.slice(Math.max(0, i - 3), i - 1).join('')) ? 'xiang2' : undefined),
    // 四点心得의 心은 xīn: 点心 단어가 가져가면 경성이 된다
    '心': (p, n, pp) => (p === '点' && n === '得' && has('一二三四五六七八九十几两', pp) ? 'xin1' : undefined),
    // 吵吵闹闹의 吵은 chǎo: 吵吵(chāochao 떠들다) 단어가 가져가지 않게
    '吵': (p, n, pp, s, i) => (/^吵吵[闹鬧]/.test(s.slice(p === '吵' ? i - 1 : i, i + 3).join('')) ? 'chao3' : undefined),
    '哪': (p, n) => (p === '然' && !isHan(n) ? 'na5' : undefined), // 当然哪！
    // 摒은 bìng(글자 기본 읽기 bǐng은 단어 摒弃·摒除와도 어긋난다). 摒住呼吸·摒息은 屏을 잘못 쓴 꼴이라 bǐng 그대로
    '摒': (p, n) => (has('住息气', n) ? 'bing3' : 'bing4'),
    // 기본 읽기가 dé라 "동사·형용사 + 得 + 보어"(睡得好·累得不行)는 de로 명시한다. dé는 획득 동사 뒤·得到/得知/得以·문장 첫머리 쪽이고,
    // 대명사·부사 뒤 得+동사는 děi. 获得·取得처럼 앞 글자가 획득 동사면 늘 dé.
    '得': _fromTable(DE_ROWS),
    // 睡着·找着는 zháo(잠들다·찾아내다), 그 밖의 동사 뒤 着는 zhe
    '着': (p, n, pp, s, i) => {
      if (p === '烧' && n === '火' && s[i + 2] === '焰') return 'zhe5';
      // 吓着你·吓着了는 "놀라게 하다" zháo. 恐吓着·惊吓着는 지속 zhe
      if (p === '吓' && !has('恐惊', pp)) return 'zhao2';
      if (p === '穿' && _dressNoun(s, i)) return 'zhuo2'; // 她的穿着很时髦·平时穿着随意. 一直穿着。는 zhe
      if (p === '机' && n === '舰') return 'zhuo2'; // 飞机着舰(착함). 看着舰队는 zhe
      if (p === '处' && has('眼手', n)) return 'zhuo2'; // 从大处着眼·从小处着手
      // 穿着前要清洗·穿着后褪色·穿着上很讲究(옷차림·착용). 穿着后跟·穿着前面印字·穿着上衣는 zhe
      if (p === '穿' && ((has('前后', n) && (!isHan(s[i + 2] || '') || has('要需应請请先逐会就再可须務务必', s[i + 2]))) || (n === '上' && has('很不比也都太', s[i + 2] || '')))) return 'zhuo2';
      // 着眼全局·从长远着眼(zhuó). 闭着眼·看着眼前·戴着眼罩는 앞 동사나 뒤 글자로 zhe
      if (n === '眼' && !has('睛泪淚镜鏡神皮珠眶角圈色光球前罩', s[i + 2] || '') && !has('闭閉眯睁睜瞪蒙红紅捂遮合斜翻眨揉含擦抹挤瞥瞅盯张張看望瞧量戴', p)) return 'zhuo2';
      if (n === '什' && s[i + 2] === '么' && s[i + 3] === '急' && !has('件事救诊用', s[i + 4] || '')) return 'zhao2'; // 你着什么急(왜 조급해해)
      if (has('睡找猜', p) && (!isHan(n) || has('了吗呢的', n) || (p === '找' && has('他她它们我你', n)))) return 'zhao2';
      // 你猜着没有·买着了·见着吗: 결과를 묻는 了·没·吗 앞의 着도 zháo
      if (has('找猜买见', p) && has('了没吗', n)) return 'zhao2';
      if (has('找见碰', p) && pp === '没') return 'zhao2'; // 没找着手机·没见着他: 못 찾았다(결과)는 zháo
      // 찾는 중(正找着·刚才找着·寻找着)과 달리 성취·가능을 나타내는 부사 뒤 找着는 결과보어 zháo.
      if (p === '找' && isHan(n) && !/^(?:找[着著])/.test(s.slice(i + 1, i + 3).join('')) && /(?:[^刚方适]|^)(?:才)$|(?:终[于於]|总算|好不容易|能|难)$/.test(s.slice(Math.max(0, i - 6), i - 1).join(''))) return 'zhao2';
      // 差点踩着·险些砸着人: 거의 일어날 뻔한 결과라 zháo
      if (has('踩砸扎轧打撞碰划摔磕烫冻累凉', p) && /(?:差点儿?|差一点儿?|险些)$/.test(s.slice(Math.max(0, i - 6), i - 1).join(''))) return 'zhao2';
      // 小心踩着我·别砸着人: 뒤가 끝이거나 당한 사람일 때만. 踩着石头过河·被踩着脖子는 지속 zhe
      if (has('踩砸扎轧', p) && (!isHan(n) || has('了吗呢我你他她它人', n) || (p === '扎' && n === '手')) && /(?:小心|当心|没|被|别)$/.test(s.slice(Math.max(0, i - 3), i - 1).join(''))) return 'zhao2';
      // 别冻着·小心烫着·别累着(탈 나다)는 zháo — 앞에 别·小心·被·没·怕가 없으면(我累着呢) 지속 zhe 그대로
      if (s && has('烫冻累凉碰磕摔', p) && (!isHan(n) || has('了吗呢', n)) && /[别心被没怕]/.test(s.slice(Math.max(0, i - 6), i - 1).join(''))) return 'zhao2';
      return p !== '' && !has(ZHE_KEEP_NEXT, n) ? 'zhe5' : undefined;
    },
    // 意味著作為·讀著書처럼 著書·著作 앞이 동사·意味면 조사 zhe
    '著': (p, n, pp, s, i) => (has('卓显昭', p) || (p === '知' && pp === '微') ? 'zhu4' : has('味读看写', p) ? 'zhe5' : RULES['着'](p, n, pp, s, i)),
    // 禁区待超过3秒(머물다 dāi). 接待超过·虐待超过·有待超过의 待는 dài
    '待': (p, n, pp, s, i) => (n === '到' && !isHan(p)) || (p === '以' && (!isHan(n) || has('阵目首', pp))) || (p === '可' && pp === '不') ? 'dai4' : ((has(DAI_NEXT, n) && !has(DAI_NOT_PREV, p)) || (n === '超' && s[i + 2] === '过' && !has('等招看对款虐优接期亏善厚薄宽有交礼担相', p)) ? 'dai1' : undefined),
    '分': (p, n, pp, s, i) => (_isMemberFen(s, i) ? 'fen4' : undefined),
    '子': (p, n, pp, s, i) => (_isMemberFen(s, i - 1) ? 'zi3' : undefined),
    '长': _fromTable(CHANG_ROWS),
    // 还没还…의 둘째 还는 "안 갚았다·안 돌려줬다"라 뒤 글자와 무관하게 huán. 还没还是·还没还没(말 반복)의 둘째 还는 hái —
    // 단 还没还没关系·没事·没问题는 "안 돌려줘도 괜찮다"라 huán
    // 还干部清白·还他一个清白(돌려주다)
    // 自助借还机: 빌리고 돌려주는 huán. 我借还是不借는 뒤가 다르다
    '还': (p, n, pp, s, i) => n === '回' && has('避应忆答', s[i + 2] || '') ? 'hai2' : // 还回应了·还回答道: 还回来(돌려주다)와 달리 回가 뒷말과 한 낱말
      _huanRepay(s, i) || _huanFixed(s, i) || _huanJustice(s, i) ? 'huan2' : p === '借' && /^(?:机|处|台|柜|设备|系统|服务|手续|记录|功能|图书)/.test(s.slice(i + 1, i + 3).join('')) ? 'huan2' : /^(?:了?些|点|一些|一部分|部分)?(?:旧|外|欠)债/.test(s.slice(i + 1, i + 7).join('')) ? 'huan2' : (p === '不' && (!isHan(n) || n === '的') && /(?:借钱|借款|欠钱|欠款|贷款)[^，。；！？]*$/.test(s.slice(Math.max(0, i - 14), i).join(''))) ? 'huan2' : // 借钱还想着不还的人. 不还手·不还口는 뒤가 한자라 해당 없음
    /^(?:干部|他们?|她们?|我们?|你们?|其|人民|人家|百姓|当事人|社会|受害者)(?:一个|个)?清白(?![着的无])/.test(s.slice(i + 1, i + 12).join('')) ? 'huan2' : _isHaiGei(s, i) ? 'hai2' : ((p === '没' && pp === '还' && n !== '是' && (n !== '没' || has('关事问', s[i + 2] || ''))) || has(HUAN_NEXT, n) || (has('房车学信', n) && has('贷款', s[i + 2] || '')) || has(HUAN_PREV, p) || (s[i + 1] === '了' && has(HUAN_NEXT, s[i + 2] || '')) || (s[i + 1] === '了' && !isHan(s[i + 2] || '')) || ((n === '' || /[，。！？、；：,.!?）)]/.test(n)) && !has('且今仍', p)) || (n === '的' && has('要该够', p)) || (p === '要' && !has('只主重', pp) && n === '多' && s[i + 2] === '少') || _huanPronounObject(s, i) || (p === '没' && has('你我他她它', n) && s[i + 2] === '的') || (n === '了' && /^了(?:这|那|一|两|三|四|五|几|全部|所有)(?:笔|点|些|份|部分|大部分|一部分|全部)?(?:钱|款|债|贷|欠款|利息|本金)/.test(s.slice(i + 1, i + 9).join(''))) ? 'huan2' : undefined),
    // 기본 읽기 jiào(教育·教室·宗教)가 많고 그 읽기는 밑줄 없이 둔다(NO_MARK_READ).  "가르치다" jiāo는 문장 구조(_isJiaoTeach)로 먼저 보고, 나머지는 뒤에 가르침을 받는 사람·과목이 올 때만 잡는다. 教会+대명사·教学生은 단어 표가 먼저 가로채서 build-pinyin-data.js에서 따로 넣는다.
    '教': (p, n, pp, s, i) => {
      if (_isJiaoTeach(s, i)) return 'jiao1';
      // 教教我·娘老子教的: 가르치다(jiāo). 宗教教派·佛教的는 뒤 대상·앞 사람이 달라 해당 없음
      if ((n === '教' && /^教(?:我|你|他|她|大家|一下|孩子)/.test(s.slice(i + 1, i + 4).join(''))) || (p === '教' && /^(?:我|你|他|她|大家|一下|孩子)/.test(s.slice(i + 1, i + 3).join(''))) || (n === '的' && /(?:爸|妈|娘|爹|老子|师傅|老师|爷爷|奶奶|哥哥|姐姐)$/.test(s.slice(Math.max(0, i - 3), i).join('')))) return 'jiao1';
      const n2 = s[i + 2] || '';
      if (has('宗主佛道督耶传傳回新犹猶印拜邪异異兰蘭信入改皈', p)) return undefined; // 宗教人口·天主教人士처럼 종교 이름 끝의 教
      if (p === '领' || p === '領') return undefined; // 领教了
      if (p === '请') return undefined; // 请教你(묻다)는 jiào — 아래 教你(가르치다) 판정에 뺏기지 않게
      if (JIAO_SUBJECTS.indexOf(s.slice(i + 1, i + 3).join('')) >= 0 && !has('太度门嘛正', p)) return 'jiao1'; // 在中学教数学. 宗教历史·佛教音乐는 위 종교 글자에서 먼저 빠지고, 犹太教·印度教 뒤의 과목 이름도 jiào
      if (_jiaoWhat(s, i)) return 'jiao1';
      if (has('我你他她它咱谁给', n) || n === '孩' || n === '得') return 'jiao1';
      if (n === '人') return has('员員', n2) ? undefined : 'jiao1'; // 教人如何处事. 惩教人员(교정 공무원)은 jiào
      if (n === '小') return has('孩朋', n2) ? 'jiao1' : undefined;
      if (n === '大') return n2 === '家' ? 'jiao1' : undefined;
      if (has('英汉中法日德韩俄西', n)) return has('语文語', n2) || (n === '西' && n2 === '班' && !has(JIAO_FIXED_PREV, p) && !has('执執', p)) ? 'jiao1' : undefined; // 教英语·教中文·教西班牙语(执教西班牙队의 jiào는 제외). 敢教日月换新天(教=让, jiào)처럼 다른 꼴은 undefined로 끝낸다
      if (/^[这那该每][门种个](?:语言|课程|科目|学科|语|课)/.test(s.slice(i + 1, i + 6).join(''))) return 'jiao1'; // 教这门语言·教每门课
      // 教了·教过·教着: 앞이 請教·任教·执教·受教·管教·家教·说教·身教처럼 jiào로 굳은 글자가 아니면 동사 jiāo (他教书教了二十年·教过我)
      if (has('了过着', n)) return has(JIAO_FIXED_PREV, p) ? undefined : 'jiao1';
      if (n === '的' && has('我你他她们所', p)) return 'jiao1'; // 我教的是地理·所教的内容
      if (p === '敢') return 'jiao1'; // 敢教日月换新天
      // 과목 이름은 목록으로 다 못 잡으니(教数学·教历史·教物理) 앞이 주어·조동사이고 뒤가 교(教育·教堂·教授·教区)·교인 쪽 글자가 아니면 가르치다로 본다.
      if (has('我你他她它们咱谁能会要想去来可以不也还都就在曾才只将该应愿肯敢师生人', p) && !has('育授师師堂室练練科材徒训訓导導信士宗皇职職义義派区區条化廷养活会會学學版员員', n)) return 'jiao1';
      return undefined;
    },
    // 冲(chòng)은 "~을 향해"(冲着·冲我)와 "세다"(口气很冲). 기본 읽기 chōng은 冲出·冲过·冲突 같은 "돌진·충돌"이 맞다. 缓冲着·首当其冲我们은 chōng.
    '冲': (p, n) => {
      if (n === '着') return has('缓', p) ? undefined : 'chong4';
      if (has('我你他她它咱谁', n)) return has('其', p) ? undefined : 'chong4';
      if ((!isHan(n) || has('的了啊呢', n)) && has('很太真挺好些点', p)) return 'chong4';
      return undefined;
    },
    // 비교 시험(새 문장 116개)에서 밑줄 없이 틀린 다음자들. 기본 읽기가 대부분 맞아서 틀리는 꼴만 좁게 잡는다.
    // 漂亮(piào)·漂白(piǎo) 말고 "물에 뜨다" piāo는 漂在·漂着·漂向 같은 방향·장소 말이 뒤따를 때.
    '漂': (p, n) => (has('在着向到过走进出浮流洋泊移', n) ? 'piao1' : undefined),
    // 撒谎·撒娇·撒手는 sā, 뿌리다 sǎ는 뿌리는 것(盐·糖·种)이나 방향(在·满·向)이 뒤따를 때. 耶路撒冷·撒哈拉·凯撒는 단어 표가 먼저 잡는다.
    '撒': (p, n, pp, s, i) => (n === '了' && !isHan(s[i + 2] || '') && !/[网網谎謊娇嬌野气氣泼潑欢歡尿]/.test(s.slice(Math.max(0, i - 4), i).join('')) && !/[手腿][也都全]?$/.test(s.slice(Math.max(0, i - 2), i).join(''))) ? 'sa3' : ((has('盐糖粉水种沙灰面花雨肥药米点些在上满进向落到', n) || (has('了一', n) && has(n === '一' ? '把' : '一满', s[i + 2] || '')) || /^了(?:好多|很多|不少|大半|半|整|几滴|一些|花|盐|糖|水|粉)/.test(s.slice(i + 1, i + 4).join('')) || (n === '得' && !has('娇很太真好特非十', s[i + 2] || ''))) && !has('凯凱路', p) ? 'sa3' : undefined), // 撒了一地·还撒了好多·奶茶撒了半杯·撒得地毯上(쏟다 sǎ). 撒了谎·撒娇는 sā 그대로
    // 钻研·钻进·钻出(zuān)이 钻石·钻戒·钻头(zuàn)보다 말에 많이 쓰여, 뒤가 보석·공구 쪽일 때만 zuàn
    '钻': (p, n) => (has('石戒头机床子', n) || has('电水金刚颗枚冲血环', p) ? undefined : 'zuan1'), // 一颗钻·水钻·电钻·金刚钻·血钻·环钻·钻子는 zuàn
    // 能量差·价差처럼 "차이" chā. 差不多·差点은 chà
    // 吴王夫差·向夫差는 인명 chāi. 丈夫差不多는 pp가 丈이라 해당 없음
    '差': (p, n, pp) => p === '夫' && has('王向', pp) && !has('不点一很太', n) ? 'chai1' : (p === '极' && !has('为是值异距别额价', n)) ? 'cha4' : (!has('不点一', n) && (has('价压温视色落逆顺偏误极速', p) || (p === '量' && pp === '能') || (p === '时' && has('倒有没无', pp))) ? 'cha1' : undefined), // 质量差(품질 나쁨)·当时差一点은 chà

    // 挣扎만 zhēng, 돈을 벌다·벗어나다(挣钱·挣脱·挣的钱)는 zhèng
    '挣': (p, n) => (n === '扎' ? 'zheng1' : 'zheng4'),
    // 晕动病·晕动症(멀미)은 yùn. 头晕动不了는 yūn
    '晕': (p, n, pp, s, i) => (n === '动' && has('病症', s[i + 2] || '') ? 'yun4' : undefined),
    // 太闷了·很闷은 공기가 답답한 mēn. 纳闷·沉闷·郁闷·闷闷不乐는 mèn이고 단어 표/기본 읽기가 맞다.
    '闷': (p, n, pp, s, i) => ((has('太很挺真好较', p) && !has('闷热', p + n) && (!isHan(n) || has('了啊的呢吧', n))) || (p === '又' && (!isHan(n) || n === '又' || n === '热')) || (n === '在' && !has('烦郁苦愁纳气憋沉忧', p) && /^闷在(?:家|屋|房|宿舍|车|被|心)/.test(s.slice(i, i + 5).join(''))) ? 'men1' : undefined), // 又长又闷·又闷又热. 闷在屋里(틀어박히다)·闷在心里(말 안 하다)
    // 转圈·转悠·团团转·转来转去·绕着X转은 zhuàn(빙빙 돌다), 그 밖은 zhuǎn(방향을 바꾸다)
    '转': _fromTable(ZHUAN_ROWS),
    // 涨价·房价涨了의 zhǎng(오르다)가 기본이고, 얼굴이 붉어지는 涨红·涨得通红·涨得满脸와 배가 더부룩한 肚子涨(胀의 뜻)만 zhàng. 기본 읽기엔 밑줄을 달지 않는다(NO_MARK_READ).
    '涨': (p, n, pp, s, i) => ((n === '得' && (s[i + 2] === '通' || (s[i + 2] === '满' && s[i + 3] === '脸'))) || (n === '红' && (has('脸面颈脖', p) || (s[i + 2] === '了' && s[i + 3] === '脸'))) || (n !== '价' && /肚子(?:[都也又很就还好太]|有点儿?)*$/.test(s.slice(Math.max(0, i - 6), i).join(''))) ? 'zhang4' : undefined),
    // 睡了一整天的觉·睡不着觉처럼 睡와 觉 사이에 몇 글자가 끼어도 jiào. 感觉·发觉처럼 jué로 굳은 앞 글자는 제외한다.
    '觉': (p, n, pp, s, i) => {
      if (has('得悟察醒', n)) return undefined;
      // 一觉睡到天亮·一觉起来: 잠을 한 번 잔 것. 一觉得冷은 위의 得에서 빠진다
      if (has(JIAO_PREV, p) || (p === '一' && (pp === '睡' || !isHan(n) || has('起睡', n) || (n === '到' && s[i + 2] === '天')))) return 'jiao4';
      if (has(JUE_NOT_PREV, p)) return undefined;
      for (let j = i - 2; j >= 0 && j >= i - 6 && isHan(s[j]); j--) if (s[j] === '睡') return 'jiao4';
      return undefined;
    },
    // 기본 읽기가 wèi라 wéi("~이 되다·~로 삼다")는 앞뒤로 명시한다. wèi는 "~를 위해": 因为, 문장 첫머리, 대명사·조동사 뒤. 为人·为止·为难은 wéi 쪽.
    '为': _fromTable(WEI_ROWS),
    '地': _fromTable(DI_ROWS),
    // 凯勒·米勒처럼 이름 끝 勒는 lè. 勒紧·勒住처럼 졸라매는 말만 lēi (勒索·勒令은 단어 표)
    '勒': (p, n, pp, s, i) => (has('紧住死着断出痕', n) || (n === '进' && !_leName(s, i)) ? 'lei1' : 'le4'),
    // 来得了吗·走得了처럼 동사 + 得 + 了가 절 끝이면, 帮得了我·睡得了觉·生得了火처럼 뒤에 목적어가 와도 帮·睡·生 뒤는 가능보어 liǎo (他得了感冒의 得了는 앞이 동사가 아니다)
    // 得了326分(점수를 얻었다)의 了는 le
    '了': (p, n, pp, s, i) => (p === '算' && pp === '就' && n === '事' && !isHan(s[i + 2] || '')) ? 'liao3' : (p === '未' && (!isHan(n) || has('的情之事愿案责', n))) ? 'liao3' : // 尘缘未了·未了的责任·未了情 (未了解 등은 단어 了解)
      (p === '得' && /[0-9０-９]/.test(n)) ? undefined : ((p === '不' && n !== '解') || (p === '得' && ((has('来去走做办吃干受帮跑忘少拿', pp) && (!isHan(n) || has('吗吧呢啊么', n))) || has('帮睡生', pp) || _vDeLiao(s, i))) || (n === '无' && LIAO_WU.has(s.slice(i + 2, i + 4).join(''))) ? 'liao3' : undefined),
    // 了无 + 牵挂·生趣(조금도 없다)는 liǎo. 看了无数次·做了无谓的事처럼 了(완료)+无X는 le라 LIAO_WU의 몇 말만 성어 단위로 받는다
    // 기본 읽기가 xíng이라 줄(行)만 앞뒤로 잡는다: 第四行·三行土豆·这一行已经
    // 行星·行为·行驶·行贿·行径·行动은 xíng. 银行动态처럼 银行 + 动…은 제외
    // 排成了一行처럼 了가 끼어도, 写了五行。·一共有四行。처럼 수사 + 行으로 절이 끝나도 줄(háng). 阴阳五行(오행)은 수사 앞이 了有成写读共가 아니라 그대로
    '行': (p, n, pp, s, i) => (_bankHang(p, n, pp, s, i) || _tradeHang(s, i) || _codeLine(p, n, pp, s, i) || (has('这那哪每几', p) && /^(?:代码|代碼|文字|字|诗|小字|内容|命令|数据|注释)/.test(s.slice(i + 1, i + 3).join('')))) ? 'hang2' : (p === '卖' && pp === '拍' && !has('为动径走驶', n)) ? 'hang2' : (has('星为驶贿径', n) || (n === '动' && !has('银同内外商', p)) ? 'xing2' : undefined) || ((pp === '第' && has('一二三四五六七八九十', p)) || (has('一二三四五六七八九十两每', p) && has('写文字诗空码土已跨线书', n)) || (p === '一' && (n === '' || /[，。！？、；：,.!?]/.test(n)) && (has('排成站列写', pp || '') || (pp === '了' && has('排成站列写', s[i - 3] || '')))) || (has('二两三四五六七八九十几', p) && (n === '' || /[，。！？、；：,.!?]/.test(n)) && has('了有成写读共', pp || '')) || (p === '一' && has('这那另哪干爱', pp || '') && n !== '人') || (p === '一' && HANG_AFTER_ONE.test(s.slice(i + 1, i + 8).join(''))) || (/(?:前|后|後|末|首)[二两兩三四五六七八九十几幾0-9]+$/.test(s.slice(Math.max(0, i - 5), i).join('')) && !has('动動为為业業人程进進走文善驶李', n)) ? 'hang2' : undefined), // 这一行·干一行爱一行(줄·업종). 一行人(일행)은 앞말이 없어 xíng 그대로
    // 重重地(세게)는 zhòngzhòng. 困难重重·重重叠叠의 chóngchóng은 뒤가 地가 아니라 그대로
    // 重重击打·重重摔倒의 重重은 "세게" zhòng. 重重(겹겹이 chóngchóng) 단어보다 뒤 동사가 이긴다
    // 多重身份·多重因素(겹 chóng). 许多重要·很多重大·更多重视·有多重啊(무게)는 多가 앞말 몫이라 뺀다
    // 重读了三遍·重读经典(다시 읽다)는 chóngdú. 重读音节(강세)의 zhòngdú는 단어 표
    '重': (p, n, pp, s, i) => ((n === '读' && _rereads(s, i)) || _doAgain(s, i) || _dailyAgain(s, i)) ? 'chong2' : (p === '多' && isHan(n) && !has('要大点磅症视量啊吗呢', n) && !has('许許很众眾诸諸更极较最太好魯鲁', pp)) ? 'chong2' : (has('注尊慎郑侧偏', p) && has(CHONG_NEXT, n)) ? 'zhong4' : (/^重重(?:击|打(?!算|破|开)|摔|撞|砸)/.test(s.slice(p === '重' ? i - 1 : i, i + 4).join(''))) ? 'zhong4' : (n === '考' && !has('看注着侧偏尊慎郑敬珍器倚借体比权载贵严沉隆加繁推自', p) && !has('试虑验察核量查评', s[i + 2] || '')) ? 'chong2' : (_weightAfter(s, i + 1) || (p === '两' && isLiangZhong(s, i - 1)) || (n === '重' && (s[i + 2] === '地' || (s[i + 2] === '的' && _heavyAt(s, i + 3)))) || (p === '重' && (n === '地' || (n === '的' && _heavyAt(s, i + 2)))) ? 'zhong4' : has(CHONG_NEXT, n) || (n === '绘' && s[i + 2] !== '画') ? 'chong2' : undefined),
    // 将来·即将·将要·将会의 将(부사)은 jiāng. 将军도 jiāng. 将领·将士·将才·将帅·名将·老将·武将처럼 "장수"일 때만 jiàng
    '将': (p, n, pp, s, i) => (n === '军' && has('老名猛良', p) && !has('团事衔区医', s[i + 2] || '')) ? 'jiang1' : (p === '中' && (n === '' || has('，。、）：； \t0123456789', n))) ? 'jiang4' : (((has('士才帅官', n) || (n === '领' && s[i + 2] !== '先')) || has('名武老悍猛败战良', p) || (p === '少' && !has('多较至最', pp))) ? 'jiang4' : 'jiang1'),
    // 参与는 cānyù — 参가 shēn(人参)으로 읽히는 기본값을 바로잡는다
    '参': (p, n) => (n === '与' ? 'can1' : undefined),
    // 中了病毒·中了彩票·中了圈套·中了奖(당하다·맞다)는 zhòng. 中了/中过 뒤가 이 명사일 때만(其中了解 같은 말은 해당 없음). 中了一等奖·中过大奖처럼 등급·大가 끼어도 바로 뒤가 奖이면 같다
    // 两罚一中·四罚三中·罚球不中(농구 자유투 적중)은 zhòng
    // 历史中举个例子의 中은 "~에서" zhōng. 中举(zhòngjǔ 과거 급제) 단어가 가져가지 않게
    // 要是中了·如果中了(맞다·당첨) 은 zhòng. 之中了解 같은 꼴과 갈리게 가정 접속어 뒤만 본다
    // 太大意了·麻痹大意·大意失荆州(부주의)는 yi 경성. 段落大意·很大意义는 yì
    '意': (p, n, pp, s, i) => {
      if (p !== '大' || has('义图见思识愿外', n || '　')) return undefined;
      const before = s.slice(Math.max(0, i - 4), i - 1).join('');
      const tail = s.slice(i + 1, i + 4).join('');
      if (/(?:粗心|麻痹|疏忽|轻敌|一时)$/.test(before) || /^失(?!落)/.test(tail)) return 'yi5';
      return /(?:太|别|不|不要|不可|切勿|不能|不可以|轻松|就|我|们)$/.test(before) && /^(?:[了哦啊呀]*)(?![一-鿿])/.test(tail) ? 'yi5' : undefined;
    },
    '中': (p, n, pp, s, i) => (_isMarkedIn(s, i) || _centerAfterHit(s, i) || _duringHit(s, i)) ? 'zhong1' : _zhongHit(s, i) ? 'zhong4' : ((n === '计' && has('划算量', s[i + 2] || '')) || (n === '风' && s[i + 2] === '险') || (p === '打' && n === '心' && pp === '攻') || (p === '看' && n === '医') || (p === '命' && has('革使', pp) && !has('即纵假迫致', s[i - 3] || ''))) ? 'zhong1' : (n === '了' && /(?:要是|如果|万一)$/.test(s.slice(Math.max(0, i - 2), i).join(''))) ? 'zhong4' : ((n === '举' && s[i + 2] === '个') || (n === '意' && /^(?:关系|两国|经贸|双边|友好)/.test(s.slice(i + 2, i + 4).join('')))) ? 'zhong1' : ((has('一二两三四五六七八九十', p) && pp === '罚') || (p === '不' && pp === '球' && s[i - 3] === '罚') || (has(ZHONG4_NEXT, n) && !(n === '选' && (has('从者其之间当个期', p) || has('出拔择取用定', s[i + 2] || '')))) || (has(ZHONG4_PREV, p) && !(p === '看' && has('国央心午文', n))) || (has('了过', n) && (has('病彩圈陷埋毒奖计头标', s[i + 2] || '') || /^(?:[一二三特]等|大)奖/.test(s.slice(i + 2, i + 5).join('')))) || (/[0-9０-９]/.test(p) && /[0-9０-９]/.test(n)) || (has('投命飙', p) && /[0-9０-９]/.test(n)) || (p === '连' && (n === '了' || /[0-9０-９一二两三四五六七八九十数几]/.test(n))) || (n === '状' && s[i + 2] === '元' && !has('其之当', p)) ? 'zhong4' : undefined), // 3分4中4·飙中4记·投中3球(적중 기록)
    // 这只是(zhǐ)와 这只猫(zhī)는 뒤 글자로 갈린다 — 是·有·要…가 오면 부사 只
    '只': (p, n, pp, s, i) => {
      if (p === '有' && has('小大老黑白花腻奶苍癞蛤蝴蜻蜘蚂蟑螃狮虎乌' + ZHI_ANIMAL_NEXT, n) || (p === '有' && n === '流' && s[i + 2] === '浪')) return 'zhi1'; // 汤里有只腻虫(有只能·有只在의 只는 zhǐ)
      const q = /\s/.test(p) ? (pp || '') : p; // "500 只"처럼 숫자와 사이에 공백이 낀 꼴
      // utf8只支持·H5只适用: 영문 이름에 붙은 숫자는 수량이 아니다
      if (/[0-9]/.test(q) && /[A-Za-z][0-9]+\s?$/.test(s.slice(Math.max(0, i - 8), i).join(''))) return 'zhi3';
      if (p === '只' && has('一二两三四五六七八九十', pp)) return 'zhi1'; // 一只只
      if (p === '数' && pp === '无') return 'zhi1'; // 无数只手
      const count = has(ZHI_COUNT_PREV, q) || /[0-9]/.test(q);
      const demonstrative = has('这那哪', q) && !has('是有要能会可想知', n); // 这只猫(zhī)와 这只是(zhǐ)는 뒤 글자로 갈린다
      const animal = has(ZHI_VERB_PREV, q) && has(ZHI_ANIMAL_NEXT, n);
      return count || demonstrative || animal ? 'zhi1' : undefined;
    },
    // 三处·一处·等处의 处는 chù. 处理·处于처럼 뒤가 동사 쪽이면 chǔ
    // 好处理·办好处理(好+处理)·到处理中心도 chǔ — 好处/到处가 앞 글자 묶음이어도 뒤가 理置分罚이면 处는 뒤 단어 몫
    // 交叉处·空白处·醒目处·反馈处·登记处·衔接处·中点处·大处·小处·低处·多处·那处·伤处·动力处·共同处도 chù("곳") — 단 뒤가 动词 쪽이면 chǔ(共处·处理)
    // 出口处有人·入口处排起了长队·车站的出口处。처럼 "~处"가 절 끝이거나 的·有·设·排 앞이면 장소 명사의 chù. 相处·独处·惩处·所处的·地处처럼 동사 꼴(앞 글자)은 제외
    // 挂号处在一楼·政研处就…: 창구·부서 이름. 消费处在低位·科研处在前列는 chǔ라 앞 두 글자를 좁게 본다
    '处': (p, n, pp, s, i) => (_isDeskChu(s, i) || _placeChu(s, i) || (pp === '劳' && p === '工' && !has('理置分罚于於在境决', n)) || (n === '在' && /^(?:挂号|缴费|报到)$/.test(pp + p)) || (/^(?:政研|科研)$/.test(pp + p) && !has('理置分罚于於在', n)) || /[0-9０-９]/.test(p) || p === '米' || (p === '里' && has('公英千', pp)) || n === '副' || (has('好之到各此长短用益坏住高深角界归实脖弱痛暗', p) && !(has('好到用坏住', p) && has('理置分罚', n))) || ((has('一二三四五六七八九十两几等', p) || has('大小低多点力那叉白目馈伤记接口计务', p) || (p === '同' && pp === '共')) && !has('理置分罚决境事方女长世暑于於', n)) || (isHan(p) && !has('相共独判惩论罚究受予从重严所身位地自善而现周待及', p) && (n === '' || has('，。！？、；,.!?;:）)”的有设排', n))) ? 'chu4' : undefined),
    // 假는 휴가(jià)가 아니면 거의 다 "가짜"(jiǎ)라(글자 기본 읽기도 jiǎ) 휴가 쪽만 고른다 — 앞이 请·放·休·节처럼 휴가를 내는 말이거나,
    // 三天假·一周的假처럼 절 끝이거나, 请个假·请了一天假不去처럼 请·放·休 목적어 끝일 때(请看假新闻은 뒤가 명사라 jiǎ). 假期·请假 같은 단어는 단어 표가 먼저 잡는다
    // 和(hé 접속사)가 기본이고 반죽·섞다는 면和得太软·猪油和匀·把颜色和在一起(huó·huò), 마작 和了(hú)만 고른다. 和泥는 砖和泥·洪水和泥石流가 접속사라 규칙으로도 못 건다
    '和': (p, n, pp, s, i) => {
      if (n === '得' && has('面泥灰粉', p)) return 'huo2';
      // 和得软一点: 반죽 재료가 앞 절에 있어 빠진 꼴. 暖和得软·温和得很 같은 형용사는 앞 글자로 거른다
      if (n === '得' && has('软硬稀稠匀', s[i + 2] || '') && !has('温暖缓祥谦平柔随亲', p)) return 'huo2';
      if (n === '匀') return 'huo4';
      // 一人唱，众人和: 앞에서 부르고 뒤에서 받는 화답. 절 끝의 和만 본다
      if (!isHan(n) && /唱[^。！？!?]{0,8}(?:众人|大家|跟着|齐声|台下|我)$/.test(s.slice(Math.max(0, i - 12), i).join(''))) return 'he4';
      if (_isHuoHao(s, i)) return 'huo2';
      if (s.slice(i + 1, i + 4).join('') === '在一起' && /把/.test(s.slice(Math.max(0, i - 12), i).join('').split(/[。！？；!?;]/).pop())) return 'huo4';
      if (n === '了' && /麻将|打牌|摸牌/.test(s.slice(Math.max(0, i - 10), i).join(''))) return 'hu2';
      // 打牌的时候他喊了一声:和了!·这把我和了·他和了一把大牌: 打牌가 10글자보다 멀어도 쉼표 없이 이어진 한 절이면, 打牌 없이도 这把我·和了一把牌 꼴이면 hú. 暖和了·温和了는 앞 글자로 거른다
      if (n === '了' && !has('暖温柔缓祥谦平亲随', p)) {
        const clause = s.slice(Math.max(0, i - 30), i).join('').split(/[，。！？；、,.!?;]/).pop();
        if (/麻将|打牌|摸牌/.test(clause) || /[这那上下每]把[我你他她咱]?$/.test(clause) || /^了[一两几]把(?:大|小)?牌/.test(s.slice(i + 1, i + 6).join(''))) return 'hu2';
      }
      return undefined;
    },
    '假': (p, n, pp, s, i) => {
      if (_isLeave(s, i)) return 'jia4';
      if (p === '年' && _yearsFake(s, i)) return 'jia3';
      if (p === '天' && /(?:[放请休]了?|多了)俩天$/.test(s.slice(Math.max(0, i - 5), i).join(''))) return 'jia4'; // 多放俩天假
      const end = !isHan(n) || has('不去回了的', n);
      // 度个假·请几天假: 뒤에 말이 이어지면 假消息·假花 같은 가짜라 끝이나 어기조사만
      if (/度了?(?:一?个|[一几两三]个?天?)$/.test(s.slice(Math.max(0, i - 5), i).join('')) && (!isHan(n) || has('吧啊呢呗了吗的就好回去再啦哦', n))) return 'jia4';
      // 放一天假调整·多了一天假而…: 뒤에 말이 이어져도 앞이 "放·请·休 + 며칠"이면 휴가
      if (p === '天' && !has('装如若冒扮设定意借的', n) && /(?:[放请休]了?|多了)[0-9０-９一二两三四五六七八九十几半]+天$/.test(s.slice(Math.max(0, i - 7), i).join(''))) return 'jia4';
      if (has('请放休度病年婚产寒暑春事丧调销节', p) && n !== '的') return 'jia4';
      if (has('秋雪', p) && !has('装如若冒扮设定意借的', n)) return 'jia4'; // 秋假·雪假(방학). 下雪假如·下雪假装은 jiǎ
      if (has('天周月期了的', p) && !isHan(n)) return 'jia4';
      return end && /[请放休]/.test(s.slice(Math.max(0, i - 4), i).join('')) ? 'jia4' : 'jia3';
    },
    // 一场大型·一场大规模(행사)는 chǎng. 下了场大雪은 一가 빠진 꼴
    '场': (p, n, pp, s, i) => _eventChang(s, i) || ((p === '一' && (!isHan(n) || has('后才就', n)) && /[哭忙吵闹闷病兴喜气欢恼骂乱]了?一$/.test(s.slice(Math.max(0, i - 3), i).join(''))) || (p === '了' && pp === '下' && /^(?:大|小|暴|鹅毛大)?[雨雪]/.test(s.slice(i + 1, i + 5).join(''))) ? 'chang2' : (has('一二两三几', p) && has('大车梦雨雪风病灾火雾暴闹巧', n) && !(n === '大' && has('型规戏会赛学', s[i + 2] || '')) ? 'chang2' : undefined)),
    // 鞋带散了·封面散了·辫子散开(풀어지다)는 sǎn. 人群散了·会散了(흩어지다)는 sàn 그대로라 주어가 이 물건일 때만 건다
    '散': (p, n, pp, s, i) => (has('了开着', n) && /(?:鞋带|辫子|头发|封面|绳子|毛线|线团)$/.test(s.slice(Math.max(0, i - 3), i).join('')) || (n === '着' && !has('披飘发弥挥扩分消四疏失', p) && /^(?:一头|满头)?[长短乱]?(?:头发|长发|秀发|发辫|辫子)/.test(s.slice(i + 2, i + 8).join(''))) ? 'san3' : undefined),
    // 磨成粉·磨成面粉·磨成浆(빻다)는 mò. 磨成了茧·磨成刀刃(닳다·갈다)는 mó 그대로
    '磨': (p, n, pp, s, i) => (n === '成' && /^[了]?(?:面粉|粉|浆|面)/.test(s.slice(i + 2, i + 5).join('')) ? 'mo4' : undefined),
    // 屏着气·屏住呼吸(숨을 참다)는 bǐng. 屏幕·屏风은 píng 그대로
    '屏': (p, n, pp, s, i) => (has('着住', n) && has('气呼', s[i + 2] || '') ? 'bing3' : undefined),
    '佛': (p) => (has('彷髣仿', p) ? 'fu2' : undefined),
    // 露了一面·露过脸·露个脸(얼굴을 비치다)·露了马脚·露了一手·露了馅: 이합사(lòu) 사이가 벌어진 꼴. 暴露·流露의 露와 面积·面向은 뺀다
    '露': (p, n, pp, s, i) => (!has('暴揭披流透裸泄吐显袒', p) && ((/^(?:[了过過]?[一几]?[个個次回]?|[了过過]一?)[面脸臉](?![积積部容孔色貌向前板包团条粉对])/.test(s.slice(i + 1, i + 6).join('')) && !has('面脸臉', n)) || /^[了过過](?:马脚|[一两几]手|馅|富|怯)/.test(s.slice(i + 1, i + 5).join(''))) ? 'lou4' : undefined),
    '弹': (p, n, pp, s, i) => ((p === '子' && _ziThenTan(s, i - 1)) || (p === '来' && n === '去' && pp === '弹') || has('钢吉琴古奏唱簧管一肖萧贝地来跃立射', n) || p === '轻' || (has('过了得着', n) && !has('中饮子炮枪导飞核炸流', p)) || (has('进出起回', n) && !has('子炮枪导飞核', p)) || (has('能会', p) && !has('动智核性功热电', pp) && !has('药头', n)) ? 'tan2' : undefined), // 弹出·弹起(튀다)·能弹完(연주). 子弹进·导弹出·动能弹은 dàn
    // 切开·切菜는 qiē, 亲切·密切·切实는 qiè — 뒤 글자가 "자르는 대상·결과"일 때만 qiē (切记·切勿·切身은 단어 표나 기본 읽기에 둔다)
    '切': (p, n, pp, s, i) => (p === '刀' && n === '下') ? 'qie1' : ((has('开成片丝块碎菜肉断除割蛋糕苹东到胡了一木掉过', n) && !has('亲密迫确贴恳深急殷反', p)) || (has('大小丁条段', n) && !has('一密亲迫确贴恳深急殷反', p)) || (n === '细' && s[i + 2] !== '节' && !has('一密亲迫确贴恳深急殷反关热', p)) ? 'qie1' : undefined), // 切大块·切小丁(一切大小事务는 p=一이라 제외)
    // 应主办方邀请·应A国政府邀请(~의 초청에 응해)는 yìng. 应邀请他(초청해야)·应该邀请·应尽快邀请는 yīng이라 사이에 동사·부사가 있으면 제외
    // 应美方要求·应联合国要求·应当事人请求(~의 요청에 따라)도 yìng. 应满足客户要求·应该满足对方要求는 yīng — 应 바로 뒤가 조동사·부사·동사면 제외
    // 应…邀请는 "~의 초청에 응해"가 거의 전부라(应泰国总理阿努廷邀请·应俄罗斯总统普京邀请) 동사 시작만 거른다.
    // 应…要求·请求는 应严格要求自我·应有之义和内在要求·应收尽收的要求·应允…要求가 흔해 주체가 方·府·会·人처럼 단체·사람 이름으로 끝날 때만 yìng
    '应': (p, n, pp, s, i) => {
      // 应中共中央总书记…的邀请처럼 직함이 길면 的邀请로 닫히는 꼴만 길게 본다. 应向…客户发出…的邀请(yīng)은 向·给 때문에 빠진다
      const rest = Array.from(s.slice(i + 1, i + 30)).join('');
      const m = /^([^，。！？,.!?；;]{1,10}?)(邀请|要求|请求)/.exec(rest.slice(0, 13)) || /^([^，。！？,.!?；;向对给把让]{9,24}?的)(?:盛情|热情|诚挚)?(邀请)/.exec(rest);
      if (!m || YING_VERB_LEAD.test(m[1])) return undefined;
      return m[2] === '邀请' || has(YING_SUBJECT_END, m[1].slice(-1)) ? 'ying4' : undefined;
    },
    // 尝尽·用尽·应尽(的)는 jìn(다하다). 应尽快·用尽量처럼 뒤가 快量管早이면 jǐn
    // 做尽坏事·尽在眼前·尽自己所能·尽一份力·尽我的能力·尽人皆知도 jìn(다하다). 뒤가 快量管早可先이면 jǐn
    // 应收尽收·愿检尽检·应有尽有(jìn): 应·愿·能 + X + 尽 + X
    '尽': (p, n, pp, s, i) => ((has('应愿能', pp) && isHan(p) && n === p) || (has('尝用享吃喝看读写说穷耗受历应竭力做', p) && !has('快量管早可先', n)) || n === '在' || (n === '自' && s[i + 2] === '己') || (n === '一' && s[i + 2] === '份') || (n === '我' && s[i + 2] === '的') || (n === '人' && s[i + 2] === '皆') ? 'jin4' : undefined),
    // 倒入血泊은 쓰러지다(dǎo). 뒤의 酒·水 꼴 붓다(dào)와 겹치지 않는다
    // 倒在地上·倒在沙发上은 쓰러지다(dǎo). 같은 절 앞쪽에 把·将·拿·往·向이 있으면 물건을 붓는 말(把水倒在杯子里)이라 dào. 倒在其次(오히려)도 dào
    // 一头倒在床上는 같은 문장에 把가 있어도 쓰러지다(dǎo)
    '倒': (p, n, pp, s, i) => (has('冲刮', p) && !has('缓其', pp || '') && !has('进入出掉水茶车计立是', n)) ? 'dao3' : (p === '头' && pp === '一' && has('在进', n)) ? 'dao3' : (n === '了' && !isHan(s[i + 2] || '') && (has('树墙楼塔屋桥柱旗', p) || (p === '子' && pp === '房'))) ? 'dao3' : (/^倒[在入]了?血泊/.test(s.slice(i, i + 6).join(''))) ? 'dao3' : ((has('他她它我你们的声现人瘫栽', p) && n === '在') || (n === '在' && s.slice(i + 2, i + 4).join('') !== '其次' && !/[把将拿往向]/.test(s.slice(Math.max(0, i - 20), i).join('').split(/[。！？；!?;]/).pop())) || (n === '人' && s[i + 2] === '胃') || has('摁累压撞推打绊跌扑晕击放', p) ? 'dao3' : (has('油水酒茶汤', n) ? 'dao4' : undefined)), // 倒油·倒水(붓다). 不倒油처럼 단어 不倒(dǎo)가 앞서면 EXTRA_WORDS의 不倒油가 막는다
    // 划着小船·划得来(노를 젓다·수지맞다)는 huá. 计划着·规划着·筹划着는 huà
    '划': (p, n, pp, s, i) => !has('计规筹策谋企刻区', p) && (has('着得', n) || /^划(?:了|着|过)?(?:[一两几]?根)?火柴/.test(s.slice(i, i + 7).join('')) || (has('亮着燃', n) && /火柴[^，。！？,.!?]{0,4}$/.test(s.slice(Math.max(0, i - 7), i).join(''))) ? 'hua2' : undefined),
    // ↑ 划火柴·把火柴划亮도 huá(긋다)
    // 系一下鞋带·系好安全带·系上领带처럼 사이에 一下·好·上이 끼어도 묶는 系
    '系': (p, n, pp, s, i) => (has('领鞋安腰围', n) || (n === '了' && has('领鞋安腰围', s[i + 2] || '')) || (n === '一' && s[i + 2] === '下' && has('领鞋安腰围', s[i + 3] || '')) || (has('好上紧松', n) && has('领鞋安腰围', s[i + 2] || '')) || /^系[着了]?[一两][条根][^，。；！？]{0,4}?(?:绳|带子|丝带|围裙|领带|红线)/.test(s.slice(i, i + 11).join('')) ? 'ji4' : undefined),
    // 把钥匙落在家里了·把雨伞落在走道里(두고 오다)는 là. 落在地上·落在水面은 luò라 장소가 집·차·학교·회사일 때나 把 + 물건 + 落在일 때만.
    // 把目光落在·把重点落在처럼 추상 대상(떨어지다)과 落在地上은 luò
    '落': (p, n, pp, s, i) => {
      if (n === '下' && _missedLesson(s, i)) return 'la4';
      if (n !== '在') return undefined;
      if (has('家车宿公学', s[i + 2] || '') && has('里上舍司校', s[i + 3] || '')) return 'la4';
      // 护照找不到了，可能落在出租车上了: 잃어버렸다는 말 뒤의 탈것·장소는 두고 온 것. 树叶落在车上(luò)은 그 말이 없다
      if (/找不[到着]|不见了/.test(s.slice(Math.max(0, i - 20), i).join('')) && /^在[^，。！？,.!?]{0,6}(?:车|飞机|地铁|座位|酒店|餐厅)[上里]了/.test(s.slice(i + 1, i + 12).join(''))) return 'la4';
      const m = /把([^，。！？,.!?]{1,8})$/.exec(s.slice(Math.max(0, i - 9), i).join(''));
      return m && !has('光线点任责心力雨雪泪影望思', m[1].slice(-1)) && !has('地水空天海河湖山面', s[i + 2] || '') ? 'la4' : undefined;
    },
    // 把我当朋友·拿他当傻瓜(~로 여기다)는 dàng. 当成·当作는 단어 표가 잡고, 把当地人처럼 뒤가 다른 말이면 해당 없음
    // 把木箱子当椅子用·拿他当榜样·用这个当诱饵·给汤姆当生日礼物·当抹布用·当厨房用的·就当我求求你吧·你当我是傻子(~로 삼다·쓰다)도 dàng.
    // 当时·当地·当选·当着 같은 말은 뒤 글자로 거르고, 当午餐时(~할 때)는 명사 뒤에 时·间·的가 오면 제외. 当老师·当医生(되다)은 어느 틀에도 안 걸린다
    '当': (p, n, pp, s, i) => {
      // 可以当饭吃(~로 삼다). 正当饭吃到一半·每当饭吃完은 "~할 때"
      if (n === '饭' && s[i + 2] === '吃' && !has('正每恰', p) && !has('完到了饱', s[i + 3] || '')) return 'dang4';
      if (p === '就' && n === '是' && s[i + 2] !== '时' && !has('成造迁', pp || '')) return 'dang4'; // 就当是鞭策吧(~인 셈 치다). 就当是时·成就当是는 dāng
      // 正当理由·正当防卫는 단어 표가 잡고, 같은 꼴(正当权益)만 여기서 dàng
      if (p === '正' && /^(?:权益|权利|利益|诉求|要求|需求|手段|行为|收入|途径|渠道|程序|目的|防卫|理由|化|性)/.test(Array.from(s.slice(i + 1, i + 3)).join(''))) return 'dang4'; // 正当化·正当性(정당화·정당성)도
      const before = s.slice(Math.max(0, i - 9), i).join('');
      const sg = _segAt(s, i);
      if (sg[0] < i && sg[1] === i + 1) return undefined; // 把亚当的·把相当多: 앞 글자와 한 단어인 当은 "~로 삼다"가 아니다
      // 将은 "~을"(将书当枕头)일 때만. 将来·将要·将军의 将은 뒤 글자로 거른다
      if (has('成作做朋友傻外宝亲', n) && /(?:[把拿]|将(?![来要会军领近士临]))[^，。！？,.!?]{1,3}$/.test(before.slice(-5))) return 'dang4';
      if (!has(DANG_NOT_NEXT, n) && (/(?:[把拿]|将(?![来要会军领近士临]))[^，。！？,.!?]{1,8}$/.test(before) || /用[^，。！？,.!?]{1,3}$/.test(before))) return 'dang4';
      const rest = s.slice(i + 1, i + 9).join('');
      if (DANG4_NOUN_RE.test(rest) || (!has('我你他她它咱这那然', n) && /^[^，。！？,.!?]{1,4}用(?:了|的|着|吧|吗|嗎|呢)?(?:[，。！？,.!?]|$)/.test(rest))) return 'dang4';
      if (p === '就' && has('我你他她', n) && s[i + 2] !== '们') return 'dang4';
      // 就当锻炼身体了·就当没看见(~인 셈 치다). 就当兵了·就当了老师(되다)가 반대 꼴이라 뒤에 오는 말을 정해 둔다
      if (p === '就' && /^(?:救济|做善事|做好事|交学费|练习|锻炼|积德|散步|减肥|旅游|体验|没|花钱|买个)/.test(rest)) return 'dang4';
      return p === '你' && has('我你他', n) && has('是说傻', s[i + 2] || '') ? 'dang4' : undefined;
    },
    // 种下(씨를 뿌리다)는 zhòng. 物种下降·品种下처럼 명사 种 뒤에 下가 오는 경우는 제외.
    // 种了·种过·他们种的·在种·想种도 심다 — 앞이 양사·명사(这种了不起는 了不起라 제외)이면 종류 zhǒng
    '种': _fromTable(ZHONG_ROWS),
    // 盛饭·盛汤·盛满(담다)은 chéng. 기본 읽기 shèng은 盛大·茂盛 쪽
    // 给我盛碗饭·给他盛上酒·不用再给我盛了(담다)는 chéng. 给 + 사람 + 盛이어도 盛赞·盛情·盛大는 shèng
    '盛': (p, n, pp, s, i) => (has('饭汤水粥满着', n) || (has('碗勺杯盆盘', n) && !has('繁茂旺强丰兴鼎昌', p)) || (/给[我你他她它们]{1,2}$/.test(s.slice(Math.max(0, i - 3), i).join('')) && !has('赞情大典况行世名誉会宴', n)) || (has('出入起到', n) && !has('繁茂旺强丰兴鼎昌', p)) || (n === '得' && has('要不别', p)) || (has('一了', n) && /[碗勺盆盘]/.test(s.slice(i + 2, i + 4).join(''))) ? 'cheng2' : undefined), // 盛一碗饭·盛了一盘菜도 담다
    // 调大·调小·调高(소리·밝기를 맞추다)는 tiáo. 기본 읽기 diào는 声调·调查 쪽이라 앞이 소리·말 글자면 그대로 둔다
    // 声调大·音调大는 단어(성조·음높이)지만 앞 6글자 안에 把가 있으면 把低音调大·请把音乐声调小처럼 볼륨을 맞추는 뜻이라 tiáo
    // 闹钟·手表를 调到六点(맞추기)·调过音(음 맞추기)은 tiáo — 调到北京·调到六楼(전근)·调过来는 diào 그대로(대상이 시계류일 때만 건다)
    // 把手机调成静音·把颜色调成红色(맞추다)도 tiáo — 被调成·调成功 쪽은 把가 없어 diào 그대로
    // 大喝一声·怒喝·厉喝는 hè(크게 꾸짖다). 大喝一口水의 喝는 hē라 一声까지 봐야 한다
    '喝': (p, n, pp, s, i) => ((p === '大' && n === '一' && s[i + 2] === '声') || (has('怒厉断', p) && has('道声一止', n)) ? 'he4' : undefined),
    // 调强，调弱·调为飞行模式·声音调到最大은 맞추다 tiáo
    // 调减(줄이다)·调好料汁(잘 섞다·맞추다)는 tiáo. 声调好听·曲调好처럼 곡조 말 뒤는 제외
    // 空调调得太冷·把空调调至最高档: 명사 空调 바로 뒤 调는 동사라 맞추다 tiáo(空调调查·调度 같은 diào 단어는 뺀다). 调到二十六度(온도)도 tiáo
    '调': (p, n, pp, s, i) => (_tiaoSetting(s, i) || n === '减' || (p === '调' && pp === '空' && !has('查研度动任职离拨配运用包', n)) || /^[到至][零一二三四五六七八九十两0-9０-９.]+(?:摄氏)?度/.test(s.slice(i + 1, i + 8).join('')) || (n === '好' && !has('声语腔论格曲笔强基单步音蓝色情宏民', p)) || (has('强弱', n) && !isHan(s[i + 2] || '') && !has('声音语腔论格曲笔强基单色', p)) || (n === '为' && /^为[一-鿿]{0,3}(?:模式|静音|震动|振动)(?![一-鿿])/.test(s.slice(i + 1, i + 8).join(''))) || (n === '到' && s[i + 2] === '最' && has('大小高低亮暗', s[i + 3] || '') && !isHan(s[i + 4] || '') && /(?:声|音量|亮度|温度|电视|空调|手机)/.test(s.slice(Math.max(0, i - 8), i).join(''))) ? 'tiao2' : (n === '得' && has('太很更过', s[i + 2] || '') && has('低高大小快慢冷热凉暖亮暗', s[i + 3] || '') && !has('声音语腔论格曲笔强基', p)) || (n === '成' && s.slice(Math.max(0, i - 8), i).indexOf('把') >= 0) || (n === '到' && has('一二三四五六七八九十两半', s[i + 2] || '') && /[钟表闹]/.test(s.slice(Math.max(0, i - 4), i).join(''))) || (n === '过' && s[i + 2] === '音') || (has('到至成', n) && /^了?(?:静音|震动|振动|飞行)(?:模式|状态)?(?:[了吧啊或和]|(?![一-鿿]))/.test(s.slice(i + 2, i + 10).join(''))) || (has('大小高低亮暗快慢杯琴酒', n) && (!has('声音语腔论格曲笔强基', p) || (has('声音', p) && s.slice(Math.max(0, i - 6), i).indexOf('把') >= 0))) ? 'tiao2' : undefined),
    // 颇(꽤)는 pō. 사전 기본 읽기 pǒ는 옛 뜻(치우치다)이라 颇受·颇有·颇多 같은 흔한 쓰임이 모두 틀린다
    '颇': () => 'po1',
    // 铺好·铺平(펴다)는 pū. 卧铺好贵·店铺好大처럼 X铺 명사 + 好(아주)가 더 흔해, 앞이 부사·조동사·문장 첫머리이거나 把 목적어 뒤일 때만 pū로 본다
    // (X铺 명사는 목록으로 막을 수 없을 만큼 많다). 床铺好는 아래 _tokenize가 床+铺好로 나눈다(把床铺好·床铺好了吗 쪽)
    // 铺上葱丝·铺了水泥(깔다)는 pū. 通铺上·他的铺上·在铺上(침상)·店铺了解는 앞 글자로 갈라 pù
    '铺': (p, n, pp, s, i) => ((p === '可' && !has('认许', pp || '')) || (p === '以' && pp === '可')) && !has('子面位租为', n) ? 'pu1' : (has('上了', n) && !has('店商床通卧当药书肉摊的个张在从到回上下铺', p) && (p !== '地' || has('给把', pp || '')) ? 'pu1' : ((has('在开', n) && SHOP_BEFORE_PU.test(s.slice(Math.max(0, i - 2), i).join('')) && !/[把将]/.test(s.slice(Math.max(0, i - 8), i).join('')) && !has('床地桌路墙创', s[i + 2] || '')) ? 'pu4' : (has('好平', n) && (!isHan(p) || has('先已经有都要没再快就也还请得来去给帮重刚床我你他她们咱', p) || s.slice(Math.max(0, i - 5), i).indexOf('把') >= 0)) || has('着成满就出', n) || (n === '上' && s[i + 2] === '了') || (n === '了' && has('床被毯单垫', s[i + 2] || '')) || (n === '在' && (has('床地桌路墙创', s[i + 2] || '') || !has('店商门药铺', p))) || (n === '开' && p !== '' && p !== '店') ? 'pu1' : undefined)), // 铺着地毯·铺成·铺满·铺在床上·铺开(펴다). 店铺开张은 pù
    // 裂缝·门缝·痕缝의 缝은 fèng(틈). 缝合·缝纫·缝补처럼 뒤가 바느질 쪽이면 féng
    '缝': (p, n, pp) => (has('儿隙子', n) || (has('道条', p) && has('一两', pp)) || (!has('合纫补制衣', n) && has('裂痕门墙接石岩牙窗地山云', p)) ? 'feng4' : undefined), // 缝儿·门缝·牙缝은 fèng(틈), 缝纫·裁缝·缝补는 féng
    // 宁은 nìng(宁可·宁愿)이 아니면 níng — 宁夏·南宁·江宁·建宁 같은 지명과 安宁·丁宁이 대부분이다. 宁折不弯·宁为玉碎도 nìng
    '宁': (p, n) => (has('可愿肯死缺做折为', n) ? 'ning4' : 'ning2'),
    // 天干은 단어 표에서 뺐으므로 昨天干了는 기본 읽기(gàn)와 결과가 같지만, 추측 표시 판정 때문에 규칙을 남긴다
    '干': (p, n, pp, s, i) => {
      // 混干皮·冬混干夏混油(복합성 건성)
      if (p === '混' && (has('皮肌肤性', n) || /混油/.test(s.slice(i + 1, i + 5).join('')))) return 'gan1';
      // 干干的(바싹 마른). 干干的活·想干干的事는 gàn
      const dry = n === '干' ? i : p === '干' ? i - 1 : -1;
      if (dry >= 0 && !has('想要让去会能', s[dry - 1] || '') && /^干干的(?!活|事|工|是)/.test(s.slice(dry, dry + 4).join(''))) return 'gan1';
      if (p === '查' && has('湖淖', n)) return 'gan1'; // 查干湖(몽골어 음역)
      // 先干了这一杯(잔을 비우다). 干了这一行은 gàn
      if (n === '了' && /^了[这那]?[一两三四五六七八九十几]*杯(?![子具])/.test(s.slice(i + 1, i + 6).join(''))) return 'gan1';
      // 油漆变干之前·比较干，: 마르다. 改变干预·转变干部作风·比较干得好은 gàn이라 뒤가 끊기거나 조사일 때만
      if (((p === '变' && pp !== '改' && pp !== '转') || (p === '较' && pp === '比')) && (!isHan(n) || has('之了后前时', n))) return 'gan1';
      if (p === '天' && n === '地' && s[i + 2] === '支') return 'gan1'; // 天干地支
      if (p === '又' && n === '又' && has('冷热硬瘦涩燥裂黄柴渴饿', s[i + 2] || '')) return 'gan1'; // 又干又冷
      if (p === '天' && n === '了' && has('昨今明前', pp)) return 'gan4';
      // 用干布擦拭(마른 천). 松赞干布(인명)·能干布置는 뒤에 닦는 동사가 없다
      if (/^干软?布[擦抹拭蘸]/.test(s.slice(i, i + 4).join(''))) return 'gan1';
      if (n === '季' && !has('节度', s[i + 2] || '')) return 'gan1'; // 干季(건기). 干季节性工作·干季度报表는 gàn
      if (has('喉咙唇舌', p) || (p === '子' && pp === '嗓')) return 'gan1'; // 嗓子干·喉咙干·嘴唇干(마르다). 口干·眼干은 단어 표가 잡는다
      // 마르는 대상(衣服·头发)이 앞에 올 때만 gān — 他已经干了三年·作业还没干·你干了什么는 일하다 gàn이다. 干了这杯酒는 술잔을 비우는 gān
      const DRY = '服裤巾发泪汗衫袜';
      if (n === '了' && (has(DRY, p) || (p === '经' && pp === '已' && has(DRY, s[i - 3] || '')) || (has('这那一', s[i + 2] || '') && s[i + 3] === '杯'))) return 'gan1'; // 衣服已经干了·头发干了
      if (p === '没' && pp === '还' && !isHan(n) && has(DRY, s[i - 3] || '')) return 'gan1'; // 衬衫还没干
      if (p === '太' && n === '了' && !isHan(s[i + 2] || '')) return 'gan1'; // 天气太干了(너무 건조하다). 太干了 뒤가 이어지면 해당 없음
      if (has('很太真挺特别非常', p) && !isHan(n)) return 'gan1'; // 喉咙很干(마르다). 很干净·很干脆처럼 뒤가 한자면 해당 없음
      // 好干은 앞에 마르는 대상이 있을 때만 gān(衣服好干). 不太好干·这活儿好干(하기 쉽다)은 gàn
      if (p === '好' && !isHan(n) && /[服裤巾发泪汗衫袜喉嗓嘴唇舌皮肤]/.test(s.slice(Math.max(0, i - 6), i - 1).join(''))) return 'gan1';
      if (p === '不' && has('我你他她咱', n) && s[i + 2] === '的') return 'gan1'; // 不干我的事: 상관하다(干涉) 뜻은 gān
      if (has('不得', p) && has('晾拧擦烘吹晒烤抹', pp)) return 'gan1'; // 晾不干·拧不干·晒得干(마르다): 不·得가 끼어도 gān
      // 干细胞(幹細胞, 줄기세포)·巴尔干(巴爾幹)은 번체가 幹이라 gàn. 干细胞는 단어 표에 두면 干细胞学 같은 이어지는 말을 가로채 규칙으로 둔다
      if ((n === '细' && s[i + 2] === '胞') || (p === '尔' && pp === '巴') || (n === '支' && s[i + 2] === '流')) return 'gan4';
      // 乌干达(烏干達)·口干(문장 끝)은 gān
      if ((p === '乌' && n === '达') || (p === '口' && !isHan(n))) return 'gan1';
      return has('性涸旱枯货果粮脆燥爽巴扁瘪', n) || has('晾弄拧擦烘吹晒烤抹烧煮炒熬蒸', p) || (p === '口' && pp === '一') ? 'gan1' : undefined; // 干性·晾干·拧干·一口干(마르다·비우다). 干完·没干은 干活의 gàn일 수도 있어 둔다
    },
    // 相当·相似·相信·相同·相对는 xiāng. 기본 읽기 xiàng은 相片·相机·相貌·相声·照相·长相·首相 쪽이라 그쪽 앞뒤만 남긴다
    // 照张相·照了个相처럼 照相 사이에 양사·了가 끼면 단어 표가 못 묶어 앞 3글자 안의 照로 잡는다
    '相': (p, n, pp, s, i) => (/(?:狼狈|可怜|一脸苦|一脸病|没站|没坐|副苦|馋)$/.test(s.slice(Math.max(0, i - 3), i).join('')) && !has('对关信似同当反互应处识比继连爱见遇逢向伴依望隔距差约扣撞视帮让', n) ? 'xiang4' : n === '守' && s[i + 2] !== '旧' && !has('首照', p) ? 'xiang1' : has('片机貌册声面框位角', n) || has('照长首外宰摄拍', p) ? undefined : (_splitVO(s, i, '照') ? 'xiang4' : 'xiang1')),
    // 汉藏民族·汉藏语系의 藏은 티베트(zàng). 老汉藏起来·好汉藏在는 뒤 글자가 달라 걸리지 않는다
    '藏': (p, n) => (p === '汉' && has('民两交边语族区同地走关佛文', n) ? 'zang4' : has('起来住好进到在着了身匿', n) && p !== '西' ? 'cang2' : undefined), // 藏起来·藏在·藏着. 西藏·宝藏·藏族는 zàng
    '好': (p, n, pp, s, i) => (n === '打' && s[i + 2] === '听' && p !== '好' ? 'hao4' : undefined), // 他好打听别人的事(~하기를 좋아하다). 你好好打听一下는 앞이 好라 hǎo
    // 看孩子·看娃·看宝宝·帮你看着(돌보다·지키다)는 kān. 看孩子们玩·看孩子的照片·帮我看一下(보다)는 kàn 그대로 — 看着는 帮·替+대명사 뒤 절 끝일 때만
    '看': (p, n, pp, s, i) => (_kanHelp(s, i) || (n === '孩' && s[i + 2] === '子' && !has('们的很都真', s[i + 3] || '')) || n === '娃' || (n === '宝' && s[i + 2] === '宝') || (n === '着' && !isHan(s[i + 2] || '') && has('我你他她咱们', p) && has('帮替', pp)) ? 'kan1' : undefined),
    // 기본 읽기는 huǎng(晃眼·明晃晃·一晃三年·虚晃一枪·晃得眼花·徐晃·新晃·晃补之). 椅子晃·晃了晃·晃动(흔들리다)은 huàng. 앞이 빛이고 뒤가 사람이면(阳光晃得我眼睛疼·车灯晃了我一下) 눈부신 huǎng. 吊灯晃得厉害(흔들림)는 huàng
    '晃': (p, n, pp, s, i) => (has('眼白', n) || (n === '得' && s[i + 2] === '眼') || has('明一虚徐新西', p) || (has('光阳灯', p) && has('得了', n) && has('我你他她人大家', s[i + 2] || '')) || (p === '晃' && pp === '明') || n === '补' ? undefined : 'huang4'),
    // 树上结了苹果·结满果实은 jiē(열매가 맺히다). 结满冰·结上霜(얼음)·结婚·结束는 jié 그대로
    '结': (p, n, pp, s, i) => ((has('满上', n) && /^[^，。！？、；：,.!?]{0,4}[果桃苹瓜籽实浆]/.test(s.slice(i + 2, i + 7).join(''))) || (n === '了' && !has('总归终完小团集连交', p) && /^[^，。！？、；：,.!?]{0,6}[果桃苹瓜籽实浆]/.test(s.slice(i + 2, i + 9).join(''))) ? 'jie1' : has('不没沒只会會都', p) && /^[结結](?:李|桃|杏|枣|棗|梨)子/.test(s.slice(i, i + 3).join('')) ? 'jie1' : undefined), // 不结李子(열매를 맺다)
    '扎': (p, n, pp, s, i) => (has('辫头', n) || n !== '在' && /^[了着起]?[^，。,.]{0,4}(?:辫|马尾|腰带)/.test(s.slice(i + 1, i + 8).join('')) || (n === '着' && has('辫头', s[i + 2] || '')) || /^[了着起上][一几]?[条根块个]?[红白黑蓝黄花]?色?(?:布条|布带|头巾|红绳|丝带|蝴蝶结|领带|绷带|缎带|皮带)/.test(s.slice(i + 1, i + 10).join('')) ? 'za1' : undefined), // 扎辫子·扎头发(묶다)는 zā. 扎根·扎营은 zhā
    '挨': (p, n, pp, s, i) => ((has('骂打批揍训罚斥', n) && !(n === '训' && s[i + 2] === '练')) || _suffers(s, i) ? 'ai2' : undefined), // 挨骂·挨了一拳(당하다) ái. 挨着·挨家는 āi 그대로
    '塞': (p, n, pp, s, i) => (has('进入满住车给', n) ? 'sai1' : _saiName(s, i) ? 'sai4' : undefined), // 塞进去·塞车(sāi). 闭塞·语塞(sè)·要塞(sài)는 그대로
    // 양사 个는 경성 ge(3个·一个 yí ge·这个·是个·三个). 个人·个子·个别처럼 단어일 때(앞이 수사·지시어가 아니고 뒤가 그 글자)는 gè
    '个': (p, n) => (n !== '个' && (/[0-9]/.test(p) || has('一二两三四五六七八九十几半多每这那哪某', p) || (isHan(p) && !has('个各整', p) && !has('人子别性体头数儿中位税案', n)) || (n === '头' && has('调掉点磕抬回剃洗理探', p))) ? 'ge5' : undefined),
    // 경험을 나타내는 过(去过·吃过·见过)는 경성 guo. 走过来·过马路·经过·不过 같은 동사·방향보어는 guò
    // 喝过头·做过头(지나치다)의 头는 늘 막는다. 上·下·年·节·关·界·开·起 뒤 막기는 过上(살다)·过年·过关 같은 동사 过를 위한 것 — 想过上·想过年·到过年처럼 앞이 想·要·爱·到일 때만 막고, 去过上海·看过下一集은 경험 guo
    '过': (p, n) => (has('去吃见看来听学说做试用想读玩住到爱喝买写听问找去拿遇', p) && !has('来去回出进头', n) && !(has('上下起开年节关界', n) && has('想要爱到', p)) ? 'guo5' : undefined),
    // 朝鲜은 Cháoxiǎn(新鲜·鲜花의 xiān과 다르다)
    '鲜': (p) => (p === '朝' ? 'xian3' : undefined),
    // 数了数·数一数·数一遍·数一下·数数·数不清·数了三遍(세다)는 shǔ. 기본 읽기 shù는 数字·数量 쪽. 数了/数过 + 수량은 人数了·次数过처럼 앞이 명사 끝이면 해당 없음
    '数': (p, n, pp, s, i) => ((has('了一', n) && s[i + 2] === '数') || (n === '一' && _countOnce(s, i, p)) || n === '数' || p === '数' || (p === '了' && pp === '数') || (p === '一' && pp === '数') || (has('不得', n) && has('清过完', s[i + 2] || '')) || _countsAsTop(p, n, pp, s, i) || _shuTop(s, i) || (has('了过', n) && /^(?:[一二三四五六七八九十两几半0-9０-９]|好[几多])/.test(s.slice(i + 2, i + 4).join('')) &&!has('人次岁个点分总多少无', p)) || _shuVerb(s, i) ? 'shu3' : undefined),
    // 曾先生·单老师처럼 성씨 뒤에 호칭이 오면 Zēng·Shàn. 曾先后·单老师傅처럼 호칭이 아닌 말은 건드리지 않는다
    // 曾益其所不能의 曾(=增)은 zēng
    // 库什纳·帕什·阿什利처럼 음역의 什은 shí. 么 없이 shén으로 쓰는 것은 有什·为什 같은 생략꼴이라 앞 글자로 거른다
    '什': (p, n) => (isHan(p) && !has('有為为要没沒干幹凭憑图圖说說做想找问問看吃喝讲講搞算在是怕些点點甚啥', p) && !has('么麼麽嘛吗呢呀啊', n) ? 'shi2' : undefined),
    '曾': (p, n, pp, s, i) => (n === '益' && s[i + 2] === '其') ? 'zeng1' : (_surnameCall(s, i) ? 'zeng1' : undefined),
    // 单四嫂子·单大叔의 单은 성씨 Shàn. 买单大叔는 dān
    // 새 호칭은 单에만: 任局长期间·查老板的账·区局长처럼 다른 성씨 글자는 호칭 앞에서 동사·보통말로 읽힌다. 的 뒤는 下的单처럼 주문일 수 있어 뺀다
    '单': (p, n, pp, s, i) => (_surnameCall(s, i) || ((!isHan(p) || has('是叫姓和与跟找请见问', p)) && /^(?:师傅|阿姨|经理|主任|医生|同学|老板|科长|处长|局长)/.test(s.slice(i + 1, i + 3).join(''))) || (n === '雄' && s[i + 2] === '信') || (/^[一二三四五六七八九大小](?:嫂|婶|爷|叔)/.test(s.slice(i + 1, i + 3).join('')) && !has('买订下菜账', p)) ? 'shan4' : undefined),
    // 문장 끝 조사 哩는 경성. 一哩(마일)·咖哩는 그대로
    '哩': (p, n) => (!isHan(n) && !has('一二两三四五六七八九十百千万几数英海咖亿億多余餘公萬幾兩0123456789', p) ? 'li5' : undefined),
    // 记得你任哥的好: 성 + 哥·姐 호칭. 担任哥哥·一任姐姐처럼 앞이 한자면 해당 없다
    '任': (p, n, pp, s, i) => (_surnameCall(s, i) || (has('哥姐', n) && (!isHan(p) || has('的是叫姓和与跟找请见你我他她们', p))) ? 'ren2' : undefined),
    // 解·仇·朴·区·查·华도 성씨로 불릴 때만 읽기가 갈린다(解先生 Xiè·姓朴 Piáo). 이름자는 끝이 없어 단어 표로 못 막는다
    '解': (p, n, pp, s, i) => (_surnameCall(s, i) && !has(VERB_BEFORE, p) ? 'xie4' : undefined), // 解·查는 동사(请查老师的邮件)로도 쓰여 请 뒤는 성씨로 보지 않는다
    '仇': (p, n, pp, s, i) => (_surnameCall(s, i) ? 'qiu2' : undefined),
    // 문장 끝 어기조사는 경성. 절 첫머리의 감탄사 哦(ó)·哎哟(yō)는 그대로
    '哦': (p, n, pp, s, i) => (isHan(p) && (!isHan(n) || (n === '亲' && !isHan(s[i + 2] || ''))) && !has('哦噢', p) ? 'o5' : undefined), // 啃脚丫哦亲~: 손님을 부르는 亲 앞
    // 呱呱叫·顶呱呱·애칭 呱는 guā, 아기 울음(呱呱坠地·落地·而泣)만 gū. 拉呱(수다)는 guǎ
    '呱': (p, n, pp, s, i) => (p === '拉' ? 'gua3' : (/^呱呱(?:坠|落地|而)/.test(s.slice(p === '呱' ? i - 1 : i, i + 4).join('')) ? 'gu1' : 'gua1')),
    // 拧毛巾·拧耳朵(쥐어짜다·꼬집다)는 níng, 拧螺丝·拧紧(돌리다)는 기본 nǐng
    '拧': (p, n, pp, s, i) => (/^(?:了|着|一把|住)?(?:干|毛巾|耳朵|衣服|脸|胳膊|大腿|成|眉)/.test(s.slice(i + 1, i + 5).join('')) ? 'ning2' : undefined),
    '哇': (p, n) => (isHan(p) && !isHan(n) && p !== '哇' ? 'wa5' : undefined),
    // 嗯은 수긍·말머리(ǹg)가 기본이고 되묻는 '嗯？'만 ńg
    '嗯': (p, n) => (has('？?', n) ? 'n2' : undefined),
    // 문장 끝 조사 咯(lo). 咯噔·咯血는 뒤가 한자, 咯咯는 웃음소리
    '咯': (p, n) => (isHan(p) && !isHan(n) && p !== '咯' ? 'lo5' : undefined),
    '哟': (p, n) => (isHan(p) && !isHan(n) && !has('哎唉啊哼嗨嘿喔哟呦', p) ? 'yo5' : undefined),
    // 保屯路211弄·396弄12号: 상하이식 골목 번지
    '弄': (p, n, pp, s, i) => (/[0-9０-９]$/.test(p) && (/[路街村][0-9０-９]+$/.test(s.slice(Math.max(0, i - 8), i).join('')) || /^弄[0-9０-９]+号/.test(s.slice(i, i + 8).join(''))) ? 'long4' : undefined),
    // 部长朴振·导演朴…: 직함 뒤의 朴는 성씨 Piáo. 部长朴素·会长朴实은 뒤 글자로 거른다
    '朴': (p, n, pp, s, i) => (_surnameCall(s, i) || (isHan(n) && !has('素实質质拙直厚硝树刀露讷茂学风', n) && /(?:部长|总统|总理|首相|大使|议员|主席|市长|会长|社长|委员长|议长|将军|大将|导演|演员|歌手|棋手|选手|教练|外长)$/.test(s.slice(Math.max(0, i - 3), i).join(''))) ? 'piao2' : undefined),
    // 恐爪龙: 학명의 爪는 발톱 zhǎo
    '爪': (p, n) => (p === '恐' && n === '龙' ? 'zhao3' : undefined),
    '区': (p, n, pp, s, i) => (_surnameCall(s, i) ? 'ou1' : undefined),
    '查': (p, n, pp, s, i) => (_surnameCall(s, i) && !has(VERB_BEFORE, p) ? 'zha1' : undefined),
    '华': (p, n, pp, s, i) => (_surnameCall(s, i) ? 'hua4' : undefined),
    '耶': (p, n) => (n === '非' || p === '非' || n === '？' || n === '?' ? 'ye2' : 'ye1'), // 음역(皮耶罗·哈耶克)·감탄은 yē, 고문 의문(奸耶？·是耶非耶)만 yé
    // 嚼口香糖·嚼东西(씹다)는 입말 jiáo. 咀嚼·大嚼·嚼墨喷纸(글말)는 jué
    '嚼': (p, n) => (has('咀大', p) || n === '墨' ? undefined : 'jiao2'),
    // 炸鸡·炸薯条·炸了一盘鸡翅(튀기다)는 zhá. 炸弹·爆炸·炸了一座桥·炸油库는 zhà 그대로
    // 清炸·软炸·酥炸(조리법)·面包渣炸·纸包炸·油锅里炸는 zhá. 清炸弹·树干炸断은 zhà
    '炸': (p, n, pp, s, i) => ((n === '篮' && s[i + 2] !== '球' && !has('爆轰', p)) || (has('清软酥脆干', p) && (!isHan(n) || has('响鸡肉虾鱼丸粉', n)) && !(p === '干' && pp === '树')) || p === '渣' || (p === '包' && pp === '纸') || (has('鸡鱼虾薯肉丸串糕排藕茄豆', n) || (n === '油' && !has('库田罐管厂', s[i + 2] || '')) || (has('了一', n) && /[鸡鱼虾薯肉丸翅排糕串]/.test(s.slice(i + 2, i + 7).join(''))) || has('油煎', p) || (/油锅[里中内]?(?:去|内)?$/.test(s.slice(Math.max(0, i - 5), i).join('')) && !has('开毁裂弹药', n))) ? 'zha2' : undefined), // 炸篮(에어프라이어 바구니)도 튀기다
    // 我想吐。·快吐了·吐了一地·吐了奶·吐了药(게우다)는 tù. 吐了一口气·想吐槽은 tǔ 그대로
    '吐': (p, n, pp, s, i) => ((has('想要快又', p) && (!isHan(n) || has('了啊呢吧', n))) || (n === '了' && has('奶药饭', s[i + 2] || '')) || (n === '了' && s[i + 2] === '一' && has('地身床桌', s[i + 3] || '')) || (n === '了' && (!isHan(s[i + 2] || '') || s[i + 2] === '血' || /^(?:好几|[两三几])次/.test(s.slice(i + 2, i + 5).join('')))) ? 'tu4' : undefined),
    // 扇扇子·扇风·扇了他一耳光(부치다·때리다)는 shān. 一扇门·电扇·扇子는 shàn 그대로
    '扇': (p, n) => (has('了着扇风耳巴他她我你', n) && !has('一这那每', p) ? 'shan1' : undefined),
    // 挑眉·挑了挑眉毛(치켜올리다)는 tiǎo. 挑菜·挑选·目挑眉语(성어)는 tiāo 그대로
    '挑': (p, n, pp, s, i) => (n === '起' && /挑子/.test(s.slice(i + 2, i + 9).join('')) ? 'tiao1' : (n === '眉' && p !== '目') || (n === '了' && s[i + 2] === '挑' && s[i + 3] === '眉') ? 'tiao3' : undefined), // 挑起伙夫挑子(메다)
    // 剥橘子·剥了皮(껍질을 까다)는 입말 bāo. 剥削·剥夺·剥落(bō)은 단어 표가 먼저 잡는다
    '剥': (p, n, pp, s, i) => (has('皮橘桔橙花蒜葱鸡虾蛋壳香栗柚', n) || (n === '了' && has('一个皮', s[i + 2] || '')) || (has('皮壳', p) && (!isHan(n) || has('了掉下开干', n))) ? 'bao1' : undefined),
    // 卡住·卡脖子·鱼刺卡在喉咙·被卡在(걸리다)는 qiǎ. 银行卡在桌上·我的卡在哪는 kǎ 그대로(카드 이름·的·영문 뒤는 在 앞에서 카드)
    '卡': (p, n, pp, s, i) => {
      if (n === '住' || n === '脖') return 'qia3';
      // 목에 걸리는 말은 앞이 카드 이름 글자여도(这口饭卡在喉咙里) 카드일 수 없다
      if (n === '在' && /^[了]?[^，。]{0,2}[喉嗓]/.test(s.slice(i + 2, i + 6).join(''))) return 'qia3';
      if (n !== '在' || has('的行用费票存通保贺磁名身校园饭交张储值信借油禁', p) || /[A-Za-z]/.test(p) || /(?:购物|会员|电话|通话)$/.test(s.slice(Math.max(0, i - 2), i).join(''))) return undefined;
      // 在了는 명사 뒤에선 어색해 동사로 본다. 了가 없으면 被나 걸리는 자리가 뒤따를 때만
      return p === '被' || s[i + 2] === '了' || /[喉嗓门缝中半泥]/.test(s.slice(i + 2, i + 5).join('')) ? 'qia3' : undefined;
    },
    // 很粘·太粘了(끈적하다)·粘人(달라붙다)은 nián. 粘在·粘贴(붙이다)는 zhān 그대로
    '粘': (p, n) => ((has('很太真挺好特', p) && (!isHan(n) || has('了的啊呢', n))) || (n === '人' && !has('把被往给', p)) ? 'nian2' : undefined),
    '沈': (p, n) => (n === '默' ? 'chen2' : undefined), // 沈默는 沉默의 이체자. 성씨 沈(shěn)은 기본 읽기

    // 柏林·柏拉图는 bó, 柏柏尔(Berber)는 bǎi. 기본 읽기 bò는 黄柏
    '柏': (p, n) => (has('林拉', n) ? 'bo2' : (n === '柏' || (p === '柏' && n === '尔') ? 'bai3' : undefined)),
    // 甚少·甚有·甚远·甚高는 shèn. shén은 甚么(甚麼) 하나뿐
    '甚': (p, n) => (has('么麼', n) ? undefined : 'shen4'),
    '度': (p, n, pp) => (p === '缅' ? 'du4' : p === '己' && pp === '以' ? 'duo2' : undefined), // 沙加缅度(Sacramento). 揣度·忖度·度德量力의 duó는 기본 읽기
    // 豁出去·豁得出来(내놓다)는 huō. 豁达·豁然·豁免은 huò 그대로
    '豁': (p, n, pp, s, i) => (n === '出' || (n === '得' && s[i + 2] === '出') ? 'huo1' : undefined),
    // 门把(문손잡이)는 bà. 门把手는 bǎshou, 开门把东西처럼 把가 처치 전치사인 말은 bǎ라 门把 뒤가 끊기거나 坏·松·断일 때만
    '把': (p, n) => (p === '门' && (!isHan(n) || has('坏松断掉', n)) ? 'ba4' : undefined),
    '脏': (p, n) => (has('内心肝肾肺胰五', p) || n === '器' ? 'zang4' : 'zang1'), // 薄弱脏器·脏器功能는 zàng(장기)
    // 三连冠·卫冕·夺冠·冠中冠·世界杯冠亚军은 guàn(1위). 冠军이 아닌 말로 이어져도 스포츠 기사에 흔하다. 衣冠·皇冠·冠冕은 guān 그대로
    '冠': (p, n, pp, s, i) => (has('连卫夺争摘拿获双', p) || (p === '亚' && n !== '状' && !has('东南西北中利尼', pp)) || n === '亚' || (n === '中' && s[i + 2] === '冠') || (p === '中' && pp === '冠') ? 'guan4' : undefined),
    // 东西(물건)는 경성 xi. 东西南北·东西方처럼 방향이면 xī — 뒤 글자로 가른다. 단어 표에 담으면 东西南北 같은 방향 쪽을 가로채서 규칙으로 둔다.
    '西': (p, n, pp, s, i) => (p === '东' && !(has('通穿', pp) && s[i - 3] === '贯') && pp !== '贯' && !has('方部南北向半侧两边洋德欧线岸', n) && !(n === '走' && s[i + 2] === '向') ? 'xi5' : undefined), // 拿着东西走了는 물건, 东西走向만 방향
    // 背了一个书包·背孩子·背着老人·背一箱回去(짊어지다·업다)는 bēi. 后背箱·违背처럼 앞이 后手脊靠违이면 명사·违背라 제외
    '背': (p, n, pp, s, i) => (p === '手' && has('把着双', pp) && n === '在') ? 'bei4' : (_beiOnto(s, i) || has(BEI1_NEXT, n) || ((n === '来' && s[i + 2] === '背') || (p === '来' && n === '去' && pp === '背')) && !BEI_RECITE.test(s.slice(Math.max(0, i - 8), i).join('')) || (!has('后手脊靠违', p) && /^[了着]?(?:[一两三]?[个只名位])?(?:孩子|小孩|宝宝|娃|儿子|女儿|妈妈|老人|病人|伤员|书包|行李|包袱|竹篓|箩筐|老鼠|一箱)/.test(s.slice(i + 1, i + 8).join(''))) || (n === '在' && /[肩背身腰]/.test(s.slice(i + 2, i + 5).join(''))) || (n === '书' && s[i + 2] === '包') || (!has('后手脊靠违', p) && /^(?:[了着过上起]|下了)?(?:一(?:身|屁股|大笔)的?)?(?:黑锅|债|骂名)/.test(s.slice(i + 1, i + 10).join(''))) || (n === '上' && !has(BEI_BACK_PREV, p) && BEI_ONTO.test(s.slice(i + 2, i + 9).join(''))) ? 'bei1' : undefined), // 背在肩上·背书包(메다)는 bēi. 背书(외우다)는 bèi
    // 下载·满载·载客은 zài(싣다), 记载·转载·连载는 zǎi(기록)라 싣는 쪽 앞뒤만 잡는다
    '载': (p, n, pp) => ((p === '五' || p === '半') && pp === '年') ? 'zai3' : (has('下装满承超运搭', p) || has('入体客货重', n) || (p === '上' && !has('有明', n)) ? 'zai4' : undefined), // 上载(upload)는 zài, 报纸上载有·上载明은 zǎi
    // 量了量·量体温처럼 동사 量(재다)은 liáng. 앞이 대명사·조동사·문장 첫머리일 때만 — 力量·质量一 같은 명사 쪽은 앞 글자가 달라 건드리지 않는다
    '量': (p, n, pp, s, i) => {
      if (p === '量') return 'liang5'; // 量量의 두 번째
      if (p === '给' && pp === '供') return 'liang4'; // 供给量: 뒤의 过度를 보고 동사 liáng으로 읽지 않게
      // 量了量·量一量의 두 번째. 数量了·质量一처럼 첫 量이 명사의 끝이면 아니다
      if (pp === '量' && (p === '了' || p === '一') && !has('数质产重力容音能流含大销雨电热胆肚酒用器', s[i - 3] || '') && !has('化变级子刑贩身', n)) return 'liang5';
      if (_liangNoun(s, i)) return 'liang4';
      if (n === '量' || has('体血脉', n) || (p === '时' && n === '一')) return 'liang2'; // 量量你的血压·量体温·量脉搏·每小时量一次
      const person = p === '' || !isHan(p) || has('他她它我你们咱来去先再要想会能可别请帮给让被都就又也妈爸士生', p);
      // 你量过吗·我量过了·体重我昨天量过(재 본 적 있다): 주어가 사람·昨天류일 때만. 产量过剩·降雨量过大·交易量过亿은 앞이 명사라 그대로
      const pastTime = p === '天' ? has('昨前今明每', pp) : p === '晚' && pp === '昨';
      return (has('了一身', n) && person) || (n === '过' && (person || pastTime)) || _liangMeasure(s, i) ? 'liang2' : undefined;
    },
    // 树枝折了·胳膊折了·树枝被风吹折了(부러지다)는 shé. 기본 읽기 zhé는 打折·转折·把信折了(접다)이고 裤腿折了는 접힌 것이라 腿는 목록에 넣지 않는다. 규칙이 이 꼴 하나뿐이라 NO_MARK로 밑줄은 안 단다
    '折': (p, n, pp, s, i) => (n === '了' && (!isHan(s[i + 2] || '') || has('吧吗呢啊', s[i + 2])) && !/裤子?腿/.test(s.slice(Math.max(0, i - 6), i).join('')) && /(?:腿|绳子|树枝|胳膊|手臂|手指|脖子|拐杖|木棍|棍子|竹竿|树干|桅杆|翅膀|筷子)(?:[被都又给就也]*[^，。！？]{0,2}?[吹压踩摔砸撞拧掰])?[被都又给就也]*$/.test(s.slice(Math.max(0, i - 8), i).join('')) ? 'she2' : undefined),
    // 발(发)은 규칙이 이 이합사 하나뿐이라 NO_MARK_READ로 밑줄은 안 단다. 理了发展계획처럼 뒤에 발현·발전이 이어지면 이합사가 아니라서 뒤 글자로 거른다
    '发': (p, n, pp, s, i) => ((!isHan(n) || has('了的吧吗呢型店师', n)) && _splitVO(s, i, '理') ? 'fa4' : undefined),
    // 没空去(시간이 없다)는 kòng. 没空气·没空调처럼 뒤가 空 합성어면, 腾空而起(날아오르다)처럼 而가 오면 kōng
    // 空置(비워 둠)는 kòng. 高空置物·航空置业처럼 空이 앞 단어 끝이거나 领空置之不理처럼 置가 뒤 성어의 머리면 kōng
    '泊': (p, n, pp, s, i) => (has('湖洼淀', n) ? 'po1' : undefined), // 기본 읽기 bó(停泊·靠泊). 大泊湖·X泊洼처럼 뒤가 호수 말이면 pō
    // 两间空房·空房间·空出来는 kòng(비워 둔). 孙悟空出来는 이름이다
    '空': (p, n, pp, s, i) => ((n === '房' && (p === '间' || s[i + 2] === '间')) || (n === '出' && s[i + 2] === '来' && p !== '悟') || (n === '置' && p !== '领' && !/^置(?:之|若)[不度罔]/.test(s.slice(i + 1, i + 4).join('')) && !(_loadWordSet() && _segAt(s, i)[0] < i)) || (has('没抽得腾留', p) && !has('间调气中白军运港而腹', n) && !(n === '出' && s[i + 2] === '世')) || (n === '出' && (p === '所' || /^出(?:[一两几]|时间|位|手|座|地方|房|床|大片)/.test(s.slice(i + 1, i + 4).join(''))) && !(_loadWordSet() && _segAt(s, i)[0] < i)) || (n === '着' && !has('手肚双', s[i + 2] || '')) || (has('床桌椅', n) && !has('天太', p)) ? 'kong4' : undefined), // 空着(비워 둠)는 kòng, 空着手·空着肚子만 kōng
    // 咽은 목구멍(咽痛·咽部·咽干) yān, 삼키다(咽下·吞咽) yàn, 목이 메다(哽咽·呜咽) yè. 咽喉·咽炎은 단어 표가 잡는다
    '咽': (p, n) => (has('痛部干痒腔峡红肿', n) ? 'yan1' : has('哽呜', p) ? 'ye4' : undefined),
    // 幢은 현대어에서 거의 다 건물 양사 zhuàng(一幢楼). 기본 읽기 chuáng은 经幢·幢幢(어른거리다)만
    '幢': (p, n) => (p === '经' || p === '幢' || n === '幢' ? undefined : 'zhuang4'),
    // 肖는 성씨·음역(肖宏伟·肖邦)이 xiāo. 기본 읽기 xiào는 肖像·生肖·不肖·惟妙惟肖·酷肖 쪽
    '肖': (p, n) => (has('生不妙酷惟', p) || has('像似', n) ? undefined : 'xiao1'),
    // 명사 뒤 접미사 儿은 儿화(花儿 huār·门儿 ménr). 단어 표에 없는 儿화어가 글자 기본 읽기 ér로 떨어지던 것 —
    // 사람·아이를 뜻하는 ér(女儿·婴儿·幸运儿)과 儿子·儿童처럼 儿이 앞 글자인 말, 一儿一女·生儿育女는 그대로 둔다.
    // 小儿은 小儿科·小儿麻痹가 ér이지만 从小儿·打小儿·自小儿(어릴 때부터)는 xiǎor
    '儿': (p, n, pp) => (!isHan(p) || (has(ER2_PREV, p) && !(p === '小' && has('从打自', pp))) || has(ER2_NEXT, n) || ER2_WORD.has(pp + p) ? undefined : 'r5')
  };

  // 끝부분은 이름·음역(上官婉儿·宋祖儿·吉儿·酷儿)과 孙儿·乞儿·我儿·虐儿 — 뉴스 말뭉치에서 r로 잘못 바뀐 것들
  const LIAO_WU = new Set(['牵挂', '生趣', '新意', '痕迹', '遗憾', '睡意', '牵绊', '悬念', '踪影', '音信']);
  const ER2_PREV ='女婴孤健幼患宠男胎妻育托少犬豚孩侄生养一二两三四五六七八九十个的有无小乳弃寡病童蠢婉祖睿薇雪吉敏酷孙乞我继虐宝玥端奈嘉巧美基障';
  // 台儿庄·鹿儿岛는 지명, 儿茶素는 성분 이름
  const ER2_NEXT = '子童女孙媳科歌时戏化庄岛茶';
  const ER2_WORD = new Set(['幸运', '弄潮', '混血', '新生', '早产', '宁馨', '低能']);
  // 같은 절(문장부호 사이)에 가축 이름이 있는지. 牛·马는 牛人·马上이 있어 양사·합성어 꼴만 본다
  const _livestockInClause = (s, i) => {
    let a = i; let b = i;
    while (a > 0 && !/[，。！？；、,.!?;\s]/.test(s[a - 1])) a--;
    while (b < s.length - 1 && !/[，。！？；、,.!?;\s]/.test(s[b + 1])) b++;
    return /[猪羊鸡鸭鹅驴骡兔]|牲畜|[头匹]牛|[头匹]马|奶牛|耕牛|牛犊|马驹|牛群|马群/.test(s.slice(a, b + 1).join(''));
  };
  // 뜻이 갈리는 꼴만 골라 RULES보다 먼저 본다(없으면 undefined). RULES에 넣지 않은 것은 새 글자에 밑줄 판정이 따라붙지 않게 하려고
  const SENSE_RULES = {
    // ── pinyin-pro 비교: 兴
    // 흥취(xìng): 游兴·随兴·比兴·秋兴·余兴·寄兴처럼 사전 단어에 없거나 분할에서 갈린 꼴
    '兴': (p, n, pp, s, i) => {
      const end = !isHan(n);
      return has('游酒清漫诗雅狎赠', p) || n === '趣' || (n === '之' && s[i + 2] === '所' && s[i + 3] === '至') || (p === '随' && (end || has('的而地所', n)))
        || (p === '比' && (end || has('与象等', n))) || (has('秋余尽寄', p) && (end || has('节的于了', n))) ? 'xing4' : undefined;
    },
    // ── pinyin-pro 비교: 尽
    // jǐn은 "~하는 한·실컷 ~하게 두다". 无尽·穷尽 뒤의 可는 다르다
    '尽': (p, n, pp, s, i) => (((has('管快量早先够放让', n) || n === '可') && !has('无穷取详', p)) || /^尽(?:.最快|其可能)/.test(s.slice(i, i + 5).join('')) ? 'jin3' : undefined),
    // ── pinyin-pro 비교: 卷
    // 말다·휩쓸다(juǎn). 试卷发下来·问卷起草처럼 앞이 문서면 juàn. 一卷胶带 같은 두루마리 양사도 juǎn
    '卷': (p, n, pp, s, i) => {
      if (p === '画' && has('了好起', n) && pp === '把') return 'juan3';
      if (n === '子') return undefined;
      const digit = /[0-9一二三四五六七八九十]/.test(p);
      // 卷丹·卷柏·卷棚·卷云, 肉·빵 말이, 帘卷·漫卷
      if (has('饼牛酪涡倒叶绳带帆暮打漫', p) || (!digit && has('丹柏耳云棚旆浪霜线', n)) || (n === '草' && s[i + 2] === '纹') || (n === '而' && s[i + 2] === '怀') || (n === '席' && p === '如')
        || (n === '口' && (has('刃刀', p) || s[i + 2] === '或')) || (n === '装' && s[i + 2] !== '订') || (p === '不' && pp === '钩') || (p === '盘' && pp === '磁') || (p === '包' && pp === '面')
        || (p === '一' && pp === '子' && s[i - 3] === '袖') || (digit && !/第/.test(s.slice(Math.max(0, i - 5), i).join('')) && /胶片|胶带|卫生纸/.test(s.slice(i + 1, i + 7).join('')))) return 'juan3';
      if (has('试考答问画书手案宗经文长开万', p)) return undefined;
      const num = (has('一二两三四五六七八九十几半', p) || /[0-9]/.test(p)) && !/第[0-9一二三四五六七八九十]*$/.test(s.slice(Math.max(0, i - 5), i).join(''));
      return has('起走款入进土曲缩舌积叶烟帘舒须发心尺筒裙扬住着到成了铺袖毛翘刃腹', n) || (n === '纸') || (n === '一' && has('张根个卷', s[i + 2] || '')) || has('席蛋翻花龙纵春胶内舒被很太超风', p)
        || (p === '司' && pp === '寿') || (p === '士' && pp === '瑞') || (p === '一' && pp === '卷') || (num && (has('胶卫纸布铁线绳钢毛带', n) || (n === '地' && s[i + 2] === '毯'))) ? 'juan3' : undefined;
    },
    // ── pinyin-pro 비교: 著
    // 저술하다 zhù: 著《…》·著有+책. 拿著《…》·带著有色眼镜처럼 앞이 동사면 지속 조사. 不著一字는 zhuó
    '著': (p, n, pp, s, i) => {
      if (p === '不' && n === '一' && s[i + 2] === '字') return 'zhuo2';
      if (has('看读拿抱捧翻带拎夹指念听写靠举攥握藏找摆放挂贴印顺盯望对冲绕本按照沿循打守唱演播哼借冒披背揣持手等趁随跟向朝凭戴穿存住当标记列刻画附收装载配留含活坐站躺走笑想有', p)) return undefined;
      if (n === '《') return 'zhu4';
      return n === '有' && /^有[^，。；]{0,14}?(?:《|论文|著作|书|[一二两三四五六七八九十0-9]+[部本篇])/.test(s.slice(i + 1, i + 18).join('')) ? 'zhu4' : undefined;
    },
    // ── pinyin-pro 비교: 载
    // 싣다(zài)와 기록·해(zǎi). 记载·下载·搭载처럼 앞말이 정하는 것은 둔다
    '载': (p, n, pp) => {
      if (has('下装满承超运搭挂车机负记刊连转登上', p) || has('入体客货重量', n)) return undefined;
      return p === '》' || p === '原' || has('《“:：沣', n) || (has('数几两二三四五六七八九十百千', p) && !isHan(n)) || (p === '不' && has('所史', pp)) ? 'zai3' : undefined;
    },
    // ── pinyin-pro 비교: 处
    // 곳·부서(chù): 门楼处·用户处·军需处. 뒤가 理·分·于 같은 동사 꼴이면 chǔ
    '处': (p, n, pp) => (!has('理置分罚于於在境决以死事女对', n) && (has('你洼厚码', p) || /^(?:门楼|专家|人士|用户|接头|细微|保卫|军需|阅文|关押|流通|兑奖|所及|尽头|在细)$/.test(pp + p)) ? 'chu4' : undefined),
    // ── pinyin-pro 비교: 供
    // 진술·자백(gòng): 作供·供出. 提供出·可供出行·供出口는 gōng
    '供': (p, n, pp, s, i) => ((p === '作' && !has('应给养水电货暖气品', n)) || (n === '出' && s[i + 2] !== '口' && !has('提专只仅供特可以', p) && (has('了同自', s[i + 2] || '') || has('招逼叛', p))) ? 'gong4' : undefined),
    // ── pinyin-pro 비교: 干
    // 마르다·음역(gān): 滴干·喝干·鼻干·干仓·干田坝·段干(복성). 巴尔干은 대륙 표준이 gàn이라 두었다
    '干': (p, n, pp, s, i) => ((p === '滴' && pp !== '一') || p === '喝' || (p === '鼻' && n !== '部') || (n === '田' && s[i + 2] === '坝') || (p === '段' && has('木朋纶', n)) || (n === '仓' && !has('能肯会在', p)) ? 'gan1' : undefined),
    // ── pinyin-pro 비교: 应
    // 应价·有所应·来应(yìng): 응하다
    '应': (p, n, pp) => ((n === '价' && has('高出最', p)) || (p === '所' && pp === '有' && !isHan(n)) || (p === '来' && pp === '物' && !isHan(n)) ? 'ying4' : undefined),
    // ── pinyin-pro 비교: 相
    // ── pinyin-pro 비교: 了
    // 끝내다·분명하다(liǎo): 私了·终了·了然·一脱了之·末了. 走私了·周末了는 le
    '了': (p, n, pp, s, i) => ((p === '私' && !has('自走无偏隐徇营公', pp) && (!isHan(n) || has('也之的', n))) || (p === '终' && !has('年期最始月学剧片告临曲', pp) && has('都只还', n))
      || (n === '然' && (has('于於不', s[i + 2] || '') || p === '者')) || (n === '之' && !isHan(s[i + 2] || '') && has('脱走', p)) || (p === '末' && !has('周期', pp) && n === '最') ? 'liao3' : undefined),
    // ── pinyin-pro 비교: 调
    // 조절·조리(tiáo): 调校·调补·调经·调蓄·通调. 强调补充·调校长·调经费는 diào
    '调': (p, n, pp, s, i) => {
      if (has('借抽单声强基格', p)) return undefined;
      const m = s[i + 2] || '';
      return (n === '校' && m !== '长') || (n === '补' && (has('有以滋', p) || !isHan(p))) || (n === '经' && (p === '血' || has('止活', m))) || n === '蓄' || (p === '通' && n === '水') || (n === '墨' && m === '着') ? 'tiao2' : undefined;
    },
    // ── pinyin-pro 비교: 量
    // 量完体温·量了体温: 재다(liáng)
    '量': (p, n, pp, s, i) => (/^量(?:完|了|过|一下|一量)(?:了)?(?:体温|血压|身高|血糖)/.test(s.slice(i, i + 7).join('')) ? 'liang2' : undefined),
    // ── pinyin-pro 비교: 倒
    // 넘어지다(dǎo): 扳倒·树会倒下来. 把水倒下去처럼 把가 있으면 붓다(dào)
    '倒': (p, n, pp, s, i) => (p === '扳' || (n === '下' && has('来去', s[i + 2] || '') && has('会能树都被是就', p) && !/[把将往给倾]/.test(s.slice(Math.max(0, i - 10), i).join(''))) ? 'dao3' : undefined),
    // ── pinyin-pro 비교: 重
    // 权重(가중치)는 zhòng. 权重新分配는 重新
    '重': (p, n) => (p === '权' && !has('新复', n) ? 'zhong4' : undefined),
    // ── pinyin-pro 비교: 教
    // 종교의 教(jiào): 正教中文全称·该教·以教言之
    '教': (p, n, pp, s, i) => ((p === '正' && /^教中文全称/.test(s.slice(i, i + 6).join(''))) || (p === '该' && !has('应本', pp) && /^教(?:古|神|的|派)/.test(s.slice(i, i + 2).join(''))) || (p === '以' && n === '言') ? 'jiao4' : undefined),
    // ── pinyin-pro 비교: 得
    // 얻다(dé): 得来却·得重用、·投得·故得不死·所得. 惊讶得看着·迷人得要发疯은 보어 de
    '得': (p, n, pp, s, i) => {
      const m = s[i + 2] || '';
      if ((n === '来' && (has('却不', m) || p === '才')) || (n === '重' && m === '用' && (!isHan(s[i + 3] || '') || has('受提', s[i + 3]))) || (p === '投' && has('牌标', n)) || (p === '故' && n === '不' && m === '死') || (p === '所' && n === '可') || (n === '到' && p === '准' && pp === '基')) return 'de2';
      return /(?:惊讶|惊奇|吃惊)得看着|人得要(?:发疯|命|死)/.test(s.slice(Math.max(0, i - 2), i + 5).join('')) ? 'de5' : undefined;
    },
    // ── pinyin-pro 비교: 当
    // 맡다·마땅히(dāng): 当兵·当郡守·当政·当其时. 把慷慨当政绩는 dàng
    '当': (p, n, pp, s, i) => ((n === '兵' && !has('使用看', s[i + 2] || '')) || (n === '郡' && s[i + 2] === '守') || (n === '政' && !has('绩策治', s[i + 2] || '')) || (n === '其' && s[i + 2] === '时') ? 'dang1' : undefined),
    // ── pinyin-pro 비교: 그 밖
    // 娱乐
    '乐': (p) => (p === '娱' ? 'le4' : undefined),
    // 练神还虚(도교): 돌아가다 huán
    '还': (p, n) => (p === '神' && n === '虚' ? 'huan2' : undefined),
    // 지명 中都: 进入中都·克金中都
    '都': (p, n, pp, s, i) => (p === '中' && !isHan(n) && (has('入出', pp) || (pp === '金' && s[i - 3] === '克')) ? 'du1' : undefined),
  };
  // 번체 원문이 읽기를 정해 주는 글자(간체로 바꾸면 사라지는 구별)
  const TRAD_PICK = {
    // ── pinyin-pro 비교: 尽
    '儘': 'jin3',
    // ── pinyin-pro 비교: 卷
    '捲': 'juan3',
  };

  // 번체 乾이 qián인 자리: 연호·괘(乾德·乾象·乾封)와 姓+乾 인명. 晾乾처럼 말리는 동사 뒤는 gān
  const _isQian = (s, i) => !has('晾擦抹烘吹晒', s[i - 1] || '') && (has('德象封元坤兑卦隆朗符陵', s[i + 1] || '') || (s[i + 1] === '宁' && has('元一二三四五年', s[i + 2] || '')) || (has('李崔朱', s[i - 1] || '') && (!isHan(s[i + 1] || '') || has('为龙朗', s[i + 1]))));

  // 글자 하나의 읽기. s=간체로 바꾼 글자들, i=위치.
  // _charPick은 [읽기, 정한 층(rule:글자|rule:得~|default)]을 돌려주고, 읽기만 필요한 곳은 _charReading을 쓴다.
  function _charReading(s, i) { return _charPick(s, i)[0]; }
  // 규칙 호출 규약: rule(앞, 뒤, 앞앞, 문장, 위치). 번체 著가 바로 뒤에 오면 간체 着와 같다 — 규칙이 着만 보고 판정하므로 뒤 글자만 맞춰 넘긴다(盛著水).
  // 앞 글자 著는 显著地·著名의 zhù라 바꾸면 地가 dì로 틀어진다
  function _runRule(rule, s, i) {
    let ss = s;
    if (s[i + 1] === '著') { ss = s.slice(); ss[i + 1] = '着'; }
    return rule(ss[i - 1] || '', ss[i + 1] || '', ss[i - 2] || '', ss, i);
  }
  function _charPick(s, i) {
    const c = s[i];
    if (c === '家' && s[i - 1] === '人') return [_renJia(s, i)[0], 'rule:家'];
    const sense = SENSE_RULES[c] && _runRule(SENSE_RULES[c], s, i);
    if (sense) return [sense, 'rule:' + c];
    const rule = RULES[c];
    if (rule) {
      const r = _runRule(rule, s, i);
      if (r === DE_PLAIN) return ['de5', 'rule:得~'];
      if (r) return [r, 'rule:' + c];
    }
    return [_chars.get(c) || (c === '〇' ? 'ling2' : null), 'default'];
  }

  // 띄어쓰기 비용 분할의 단어 범위 [시작, 끝) — 읽기 최장일치가 이것과 엇갈리면 앞뒤 글자를 가로챘을 수 있다(知道|行李를 道行으로).
  // 읽기는 바꾸지 않고 밑줄만 단다: 엇갈린 단어를 버리면 更名为처럼 분할 쪽이 틀린 문장이 새로 틀린다.
  function _wordSpans(s, a) {
    const span = new Array(a.length);
    if (!_loadWordSet()) return span;
    for (let i = 0; i < a.length; i++) if (isHan(a[i])) span[i] = _segAt(s, i);
    return span;
  }
  // s[i]가 속한 띄어쓰기 덩어리 [시작, 끝) — 규칙(글자 하나만 보는 쪽)이 "地表·湿地처럼 단어의 일부인가"를 물을 때 쓴다
  // 배열마다 덩어리를 한 번만 나눈다: 글자마다 새로 나누면 문장부호 없는 긴 글에서 글자 수의 제곱으로 느려진다. 그래서 여기 넘긴 배열은 그 뒤에 고치지 않는다.
  const _segCache = new WeakMap();
  function _segAt(s, i) {
    if (!_loadWordSet()) return [i, i + 1];
    let spans = _segCache.get(s);
    if (!spans) { spans = []; _segCache.set(s, spans); }
    if (spans[i]) return spans[i];
    let r = i, e = i + 1;
    while (r > 0 && isHan(s[r - 1])) r--;
    while (e < s.length && isHan(s[e])) e++;
    const take = _bestTake(s, r, e);
    for (let k = r; k < e;) { const len = take[k - r]; const sp = [k, k + len]; for (let x = k; x < k + len; x++) spans[x] = sp; k += len; }
    return spans[i];
  }
  function _crosses(span, st, en) {
    const A = span[st];
    const B = span[en - 1];
    return !!A && !!B && ((A[0] < st && A[1] < en) || (B[1] > en && B[0] > st));
  }

  // 띄어쓰기 단어(结果·背景)에 묶인 자리는 읽기가 정해진 말이라 뺀다. 背着처럼 뒤 글자에 따라 갈리는 말은 목록(WEAK_KEEP_WORD)에 두어 밑줄을 남긴다.
  function _weakDefault(s, i, span) {
    if (WEAK_DEFAULT.indexOf(s[i]) < 0 || (s[i] === '调' && has(WEAK_DIAO_PREV, s[i - 1] || ''))) return false;
    const sp = span[i];
    return !sp || sp[1] - sp[0] < 2 || WEAK_KEEP_WORD.indexOf(s.slice(sp[0], sp[1]).join('')) >= 0;
  }

  // 为·得의 문맥 점수표가 보는 단서. 학습 도구(tools/pinyin-score-train.js)도 이 함수를 써야 점수와 특징이 어긋나지 않는다. s는 간체로 바꾼 글자 배열.
  function weiFeatures(s, i) {
    const at = (k) => {
      const c = s[i + k];
      if (c === undefined) return '$';
      if (/[，。、；：！？,;:!?「」『』（）()《》“”"‘’【】…—]/.test(c)) return '|';
      return /[0-9０-９]/.test(c) ? '0' : c;
    };
    const f = ['b'];
    [-3, -2, -1, 1, 2, 3, 4].forEach((k) => f.push(k + at(k)));
    f.push('L' + at(-2) + at(-1), 'R' + at(1) + at(2), 'B' + at(-1) + at(1), 'M' + at(-3) + at(-2) + at(-1), 'S' + at(1) + at(2) + at(3));
    // 왼쪽은 바로 앞 절까지(以…为는 쉼표를 넘는다), 오른쪽은 제 절 끝까지
    for (let k = 1, cl = 0; k <= 16; k++) {
      const c = at(-k);
      if (c === '$') break;
      if (c === '|') { if (++cl > 1) break; f.push('p'); continue; }
      f.push((cl ? 'm' : 'l') + c);
      const d = at(-k - 1);
      if (d !== '|' && d !== '$') f.push('n' + d + c);
    }
    for (let k = 1; k <= 16; k++) {
      const c = at(k);
      if (c === '$') break;
      if (c === '|') { f.push('e'); break; }
      f.push('r' + c);
      const d = at(k + 1);
      if (d === '|' || d === '$') f.push('z' + c, 'y' + at(k - 1) + c);
      else f.push('s' + c + d);
    }
    return f;
  }

  // 该处组屋·脖颈处·派出所处·签字处의 处는 "곳"(chù). 应该处理·着手处置·所处의 동사(chǔ)는 뒤 글자와 앞말로 뺀다
  function _placeChu(s, i) {
    if (has('理置分罚决死以于女世境事方长暑', s[i + 1] || '')) return false;
    const before = s.slice(Math.max(0, i - 3), i).join('');
    return (/该$/.test(before) && !/[应活]该$/.test(before)) || /(?:[颈腰胸肩喉膝肘崖]|派出所|签字|签到)$/.test(before);
  }

  // 점수표를 따르는 문턱. 규칙이 정한 읽기는 대개 맞아(96%·84%) 뒤집지 않고, 규칙이 못 정한 기본 읽기 자리(43%)만 맡긴다.
  const WEI_SURE_DEFAULT = 0.8;
  // 확신이 문턱을 넘고 기본 읽기와 다를 때만 [읽기, src]를 바꾼다
  function _weiScore(s, i, pick) {
    const w = P.dataZh.wei;
    if (!w || pick[1] !== 'default') return pick;
    const z = weiFeatures(s, i).reduce((sum, k) => sum + (Object.prototype.hasOwnProperty.call(w, k) ? w[k] : 0), 0) / 10;
    const p = 1 / (1 + Math.exp(-z)); // wéi일 확률
    const r = p > WEI_SURE_DEFAULT ? 'wei2' : p < 1 - WEI_SURE_DEFAULT ? 'wei4' : pick[0];
    return r === pick[0] ? pick : [r, 'score:为'];
  }

  // 得은 규칙이 근거 없이 de로 남긴 자리(DE_PLAIN)만 맡긴다. 가능보어처럼 규칙이 de로 정한 자리와 dé·děi 규칙은 두고, 확신 문턱은 교차검증으로 정했다
  const DE_SURE = 0.8;
  const DE_READ = { 2: 'de2', 3: 'dei3', 5: 'de5' };
  function _deScore(s, i, pick) {
    const w = P.dataZh.de;
    if (!w || pick[1] !== 'rule:得~') return pick;
    const plain = ['de5', 'rule:得'];
    const f = Array.from(new Set(weiFeatures(s, i)));
    // 읽기마다 따로 학습한 확률을 합 1로 맞춘다
    const ps = Object.keys(DE_READ).map((k) => [DE_READ[k], 1 / (1 + Math.exp(-f.reduce((sum, x) => sum + (Object.prototype.hasOwnProperty.call(w[k], x) ? w[k][x] : 0), 0) / 10))]);
    const total = ps.reduce((sum, x) => sum + x[1], 0);
    const best = ps.reduce((a, b) => (b[1] > a[1] ? b : a));
    return best[1] / total > DE_SURE && best[0] !== 'de5' ? [best[0], 'score:得'] : plain;
  }

  // 数数(shǔshù)도 유효한 동목 단어다. 분할까지 数数로 묶여 놓친 문맥 중
  // 수학 용어의 경계(实数|数轴) 또는 목적어가 뒤따르는 반복 동사만 의심한다. 읽기 자체는 바꾸지 않는다.
  function _shuWordMark(s, i, span) {
    const own = span[i];
    if (!own || own[0] !== i || own[1] !== i + 2 || span[i + 1] !== own) return -1;
    const before = s.slice(Math.max(0, i - 6), i).join('');
    const after = s.slice(i + 2, i + 14).join('');
    const math = /(?:[实虚复整分奇偶正负]|自然|有理|无理)$/.exec(before);
    // 确实|数数…처럼 앞말의 끝을 수학 용어 일부로 착각하지 않는다.
    // 正은 '지금 ~하는 중' 부사일 수도 있다(他正|数|数轴上的点). 문장 첫머리/장소 전치사 뒤만 받는다.
    if (math && (math[0] !== '正' || !isHan(s[i - 2] || '') || has('在沿从', s[i - 2] || ''))
      && /^(?:轴|列|值)/.test(after) && span[i - math[0].length] && span[i - math[0].length][0] === i - math[0].length) return 0;
    // 명백한 숫자 세기·그 능력/활동을 말하는 꼴과 3연속 数, 직접 목적어 없는 경우는 그대로 둔다.
    if (!isHan(s[i + 2] || '') || /^(?:数|的|了|着|过|吗|呢|吧|啊|看|时|能|会|是|能力|本领|水平|技巧|方法|习惯|经验|游戏|比赛|活动|训练|练习|教学|课程|教材|测试|软件|程序|视频|班|老师|教练)/.test(after)) return -1;
    // 数|数字/数码/数轴 등 동목 구조도 수를 세는 말이다. 분할이 틀려도 반복으로 간주하지 않는다.
    if (/^[字目码据值列轴量额式]/.test(after)) return -1;
    const action = /(?:再|先|就|来|想|需要|可以|记得|得|重新|帮忙|低头|弯腰|赶紧|仔细|认真|试着|顺便)$/.test(before)
      || /(?:请|让|叫|帮|替|麻烦|拜托|提醒)[一-鿿]{0,3}$/.test(before);
    if (!action) return -1;
    const next = span[i + 2];
    const noun = next && next[0] === i + 2 && next[1] - next[0] >= 2 && _wordPos && _wordPos.get(s.slice(next[0], next[1]).join('')) === 'n';
    // 명사·지시어 목적구 또는 관계절/방위구/개수를 묻는 목적절(还有几个…)은 동사 반복의 단서다.
    return noun || /^(?:[这那每][一-鿿]|[一-鿿]{1,8}的[一-鿿]|(?:[一-鿿]{1,5}[里内中上下边旁])?(?:有|还[有剩]|一共(?:有|是)?)[多少几])/.test(after) ? 1 : -1;
  }

  // 토큰: {t:글자 또는 한자 아닌 덩어리, p:숫자 성조 병음 또는 null}. 한자는 글자마다 하나.
  // src = 읽기를 정한 층('word:단어' | 'rule:글자' | 'score:为·得' | 'default'; 읽기 뒤에 'exception'·'fix'·'learned'가 덮으면 그것으로 바뀐다). 밑줄(g) 판정을 이 값으로 정리하려고 남긴다.
  // 규칙 상당수가 [0-9]만 보므로 전각 숫자·%는 판정용으로만 반각으로 바꾼다. 글자 수는 같아 위치가 안 밀린다.
  const _halfWidth = (x) => x.replace(/[０-９．％]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xFEE0));

  // 是2把手·公司的2把手: 직위의 2인자라 두 개가 아니다. 2把手术刀·装了2把手는 수량.
  const _isRankHand = (before, after) => /(?:^|[是任当當做为為的位名第，。：:]|[任当當做]了)$/.test(before) && /^把手(?![术術枪槍电電锯鋸斧铲鏟刀弩])/.test(after);

  // 人家: 남·그 사람이면 rénjia, 집·가구면 rénjiā. 반환값 [읽기, 밑줄]. i는 家의 자리.
  // 앞말이 X人(别人·华人·受害人)이면 人 + 家…라 jiā. 根本·特别·明白·毛病처럼 그 글자로 끝날 뿐인 말은 뺀다
  const REN_HEAD = /(?:(?:^|[^特分区告离性差派识鉴辨])别|(?:^|[^明表坦告空清])白|(?:^|[^天])黑|(?:^|[^毛])病|(?:^|[^太很真么])贵|(?:^|[^协])商|(?:^|[^工功])夫|(?:^|[^根基版书])本|(?:^|[^一在身两])旁|(?:^|[^自])主|(?:^|[^应])该|[老华军客工]|受害|当事|嫌疑|责任|负责|主持|被告|老年|中年|成年|残疾|年轻|[中美英法德日韩]国)$/;
  const HOUSEHOLD_HEAD = /(?:(?:^|[^客用账帐开储])户|姓|族|有钱|家家|小康|贫弱|运河|小桥|流水、|富|穷|贫|富裕|富贵|殷实|普通|一般|寻常|平常|宦|书香|读书|秀才|官商|庄稼|种田|渔|农|猎|豪门|寒门|流水|某|每|各|半数|多少|不少|很多|许多|其他|(?:^|[^万统唯第])一|[两几数百千万二三四五六七八九十0-9]|[一两几那这哪]家|(?:个|户|的|嫁|给|寻|找|是|出身)好)$/;
  const _renJia = (s, i) => {
    const before = s.slice(Math.max(0, i - 7), i - 1).join('');
    const after = s.slice(i + 1, i + 4).join('');
    if (REN_HEAD.test(before) || /^(?:庭|属(?!于)|乡|境(?!界)|家户户|喻户|国情|里(?![约根])|中(?![国秋午间医央介奖止毒招了过意标文等年]))/.test(after) || HOUSEHOLD_HEAD.test(before)) return ['jia1', false];
    // 的人家·有人家·个人家·嫁了人家·村里人家: 집일 때가 많지만 남일 수도 있다
    if (/(?:[的有些个他]|[嫁许](?:对了|了)?|[村镇乡山巷街城庄]里|村|崖上)$/.test(before)) return ['jia1', true];
    return ['jia5', /^[门院屋]/.test(after)];
  };

  // 同行: 같이 가면 tóngxíng, 동종업자면 tóngháng. 반환값 [行의 읽기, 밑줄]. i는 同의 자리.
  // 같이 가다는 꼴이 분명할 때만 xíng. 与X同行에서 X를 모르면 절이 거기서 끝날 때만 xíng(与新闻同行切磋는 háng)
  const TONG_PEER = /(?:国内外|国[内外际]|各地|业[内界]|同类|其他|本地|当地|外地|全美|全球|[中美英法德日韩俄]国|伊朗|广大|向|给)$/;
  const TONG_PERSON = '(?:小?伙伴|旅伴|朋友|好友|队友|车友|驴友|男子|女子|男伴|女伴|友人|乘客|旅客|游客|家人|人员)';
  const TONG_WITH = new RegExp('^(?:' + TONG_PERSON + '|者)');
  const TONG_WITH_DE = new RegExp('^的(?:' + TONG_PERSON + '|者|同事|同伴|亲友|志愿|参观|美女|伙计|还有|孩子|老人|[兄弟姐妹父母]|[0-9]+岁|人(?![士才气民工类口格物心手生间次品数性力]))');
  const TONG_GO = /(?:[0-9一二两三四五六七八九十几百]人|结伴|一路|携手|并肩|相伴|相随|风雨|同向|一起|一同|全程|陪(?:伴|着)?[你我他她]?|伴[你我他她]|带[着上]|不能|无法|可以|能否|也会|愿意|要求|一直|全家|父母|爸妈|老婆|老公|妻子|丈夫|家人|逆境|抗疫|疫境|爱|志愿|悲欢|命[^，。；！？,.;!?]{1,5})$/;
  const TONG_COMPANION = /(?:^(?:人|我们?|你们?|您|他们?|她们?|它们?|咱们?|之)|时代|梦|爱|党|趋势|自然|智慧|世界|祖国|人民|老婆|老公|妻子|丈夫|父母|爸妈|爸爸|妈妈|家人|爱人|朋友|同事|队友|孩子|女儿|儿子|姐姐|哥哥|弟弟|妹妹)$/;
  const TONG_PEER_DEED = /交流|切磋|分享|经验|合作|探讨|竞争/;
  const _tongHang = (s, i) => {
    const before = s.slice(Math.max(0, i - 10), i).join('');
    const after = s.slice(i + 2, i + 12).join('');
    const clause = after.split(/[，。；！？,.;!?]/)[0];
    if (/^(?:业|评|之间|相|切磋|交流)/.test(after)) return ['hang2', false];
    if (TONG_WITH.test(after)) return TONG_PEER.test(before) ? ['hang2', true] : ['xing2', false];
    if (TONG_WITH_DE.test(after)) {
      // 与同行的人交流经验(업계 사람)와 我和同行的伙计(일행)이 같은 꼴이라 밑줄을 남긴다
      if (/[与和跟向对给]$/.test(before)) return [TONG_PEER_DEED.test(clause) || /[向对给]$/.test(before) ? 'hang2' : 'xing2', true];
      if (TONG_PEER.test(before)) return ['hang2', true];
      return ['xing2', /^的人(?!员)/.test(after)];
    }
    if (TONG_GO.test(before) || /(?:^|[^唯第统万之])一$/.test(before)) return ['xing2', false]; // 一同行山
    const m = /[与和跟]([^与和跟，。；！？,.;!?]{1,8})$/.exec(before);
    if (m) {
      if (TONG_COMPANION.test(m[1])) return TONG_PEER_DEED.test(clause) ? ['hang2', true] : ['xing2', false];
      if (/的$/.test(m[1]) || TONG_PEER.test(m[1]) || /[国业位各]/.test(m[1])) return ['hang2', false];
      return !isHan(after[0] || '') || after[0] === '的' ? ['xing2', true] : ['hang2', true];
    }
    if (/家长$/.test(before)) return ['xing2', true];
    return ['hang2', false];
  };

  function _tokenize(text) {
    const a = Array.from(String(text));
    const s = a.map((c) => _t2s.get(c) || _halfWidth(c));
    // 번체 著는 簡體 着의 zhuó·zháo 단어(著火·著陸·著想·身著)도 겸한다 — 단어 표가 着로만 담고 있어 뒤 글자로 着에 맞춘다.
    for (let i = 0; i < s.length; i++) if (s[i] === '著' && (has(ZHAO_WORD_NEXT, s[i + 1] || '') || s[i - 1] === '身')) s[i] = '着';
    // 번체 乾은 乾隆·乾坤·乾卦만 qián이고 乾淨·餅乾·乾杯는 干(gān)이다 — 간체 干의 단어 표로 찾는다.
    // 睡不著·找不著(번체 결과보어 zháo)도 着의 규칙을 타게 한다
    for (let i = 2; i < s.length; i++) if (s[i] === '著' && s[i - 1] === '不' && has('睡找用买看猜点', s[i - 2])) s[i] = '着';
    for (let i = 0; i < s.length; i++) if (s[i] === '乾' && !_kangQian(s, i) && !_qianKept(s[i + 1] || '', s.slice(i + 1, i + 6).join(''))) s[i] = '干';
    const out = [];
    const span = _wordSpans(s, a);
    const owned = []; // 가로채기를 막은 자리의 읽기 — 글자 규칙에 다시 맡기면 같은 잘못을 되풀이한다
    let i = 0;
    let end = 0; // 지금 한자 덩어리의 끝. 덩어리마다 한 번만 찾는다
    while (i < a.length) {
      if (!isHan(a[i])) {
        let j = i;
        while (j < a.length && !isHan(a[j])) j++;
        out.push({ t: a.slice(i, j).join(''), p: null, han: false });
        i = j;
        continue;
      }
      if (end <= i) { end = i; while (end < a.length && isHan(a[end])) end++; }
      let hit = 0;
      const zhaoLead = s[i] === '着' && i > 0 && isHan(a[i - 1]) && !has(ZHAO_PREV, s[i - 1]);
      for (let len = Math.min(_maxWord, end - i); len >= 2; len--) {
        const w = s.slice(i, i + len).join('');
        // 着手는 "시작하다(zhuó)"가 흔해 拉着手·背着手처럼 손을 잡는 동사 뒤나 着手机·着手套 꼴일 때만 막는다(已经着手·请大家着手는 단어로)
        if (zhaoLead && ZHAO_BLOCK.indexOf(w) >= 0 && !ZHAO_OK(w, s, i) && !(w === '着手' && !has('拉牵握拿抓携挽搀扶拽搭抱捧摸插背揣抄提叉挥推招', s[i - 1]) && !has('机表套心指脚腕链电袋推势', s[i + 2] || ''))) continue;
        // 年成(작황)은 青年成为·去年成立·今年成绩처럼 X年 + 成X의 年成을 가로챈다 — 작황 뜻은 문장 첫머리나 今年年成·的年成 꼴이라 그 밖은 묶지 않는다
        if (w === '年成' && (has('为立绩功长熟交本果型员就', s[i + 2] || '') || (isHan(s[i - 1] || '') && !has('年的', s[i - 1])))) continue;
        if (w === '床铺' && has('好平', s[i + 2] || '')) continue; // 把床铺好는 床+铺好(침대를 펴다) — 명사 床铺로 묶으면 pù가 된다
        // 四点|心得 · 老家|长住 · 剪成|长而窄 · 历史中|举个例子 · 重重|击打(세게) · 吵吵闹闹: 앞뒤를 가로채는 단어는 이 꼴에서 묶지 않는다
        if ((w === '点心' && s[i + 2] === '得' && has('一二三四五六七八九十几两', s[i - 1] || '')) || (w === '家长' && s[i - 1] === '老' && s[i + 2] === '住' && s[i + 3] !== '院') || (w === '点心' && s[i - 1] === '有' && has('虚慌急软酸烦疼寒累', s[i + 2] || '')) || (w === '成长' && s[i + 2] === '而' && has('窄细尖扁直弯', s[i + 3] || '')) || (w === '中举' && s[i + 2] === '个') || (w === '重重' && /^(?:击|打(?!算|破|开)|摔|撞|砸)/.test(s.slice(i + 2, i + 4).join(''))) || (w === '吵吵' && has('闹鬧', s[i + 2] || ''))) continue;
        if (w === '地震' && s[i - 1] && s[i - 1] === s[i - 2] && has('撼动', s[i + 2] || '')) continue; // 深深地|震撼. 强烈地震撼动은 겹친 부사가 아니라 地震 그대로
        // 牵头|发起·领头|发起: 头发 단어가 發(발)을 경성으로 가져간다. 坐|下一班车: 坐下 단어가 下(xià)를 경성으로 가져간다
        if ((w === '头发' && has('牵领', s[i - 1] || '') && has('起布', s[i + 2] || '')) || (w === '坐下' && s[i + 2] === '一' && has('班趟站辆路', s[i + 3] || ''))) continue;
        if ((w === '长相' || w === '世相') && s[i + 2] === '守' && s[i + 3] !== '旧') continue; // 半世|相守·长|相守: 앞 단어가 相守의 相을 가져가지 않게
        if (WORD_BLOCK[w] && WORD_BLOCK[w](s, i)) continue;
        if (EDGE_BLOCK[w] && EDGE_BLOCK[w](s, i)) continue;
        if (EDGE_NEW.has(w) && !(span[i] && span[i][0] === i && span[i + len - 1] && span[i + len - 1][1] === i + len)) continue;
        // 把人家当傻瓜·给人家用·人家教你: 家当·家用·家教가 남을 뜻하는 人家의 家를 가져간다
        if (s[i] === '家' && s[i - 1] === '人' && _renJia(s, i)[0] === 'jia5') continue;
        // 感到了局限·提供了结构·拿到了解剖: 동사 뒤 조사 了를 了局·了结·了解 같은 단어가 가로챈다 — 띄어쓰기 분할이 了를 홀로 두고 앞도 단어 끝이면 묶지 않는다(不了·得了의 了는 liǎo라 제외, 我了解·不了解는 분할이 了解를 한 덩어리로 봐서 그대로)
        if (s[i] === '了' && len >= 2 && span[i] && span[i][1] === i + 1 && span[i][0] === i && i > 0 && isHan(a[i - 1]) && !has('不得', s[i - 1]) && span[i - 1] && span[i - 1][1] === i && !(w === '了却' && /^(?:了|了?(?:心|此事|[一这]桩|[一这]件|[一这]段|[一这]番|残|余生|夙|红尘|恩怨|相思|愁|牵))/.test(s.slice(i + 2, i + 5).join('')))) continue;
        // 老老实实: 외할머니 老老(lǎolao)가 AABB 중첩보다 먼저 잡히지 않게, AB(老实)가 단어이고 BB(爷爷)는 단어가 아닌 AABB의 AA는 아래 중첩 처리에 맡긴다(姥姥爷爷는 경성 둘이 사라지지 않게 제외)
        if (len === 2 && _isAABB(s, i) && _words.has(s[i] + s[i + 2]) && !_words.has(s[i + 2] + s[i + 3])) continue;
        // 看不清楚·弄不明白: 看不清·弄不明이 단어로 먼저 묶이면 남은 楚·白이 본음(chǔ·bái)으로 읽힌다 — 보어가 뒤 글자와 단어(清楚·明白)면 V不C를 묶지 않는다
        if (len === 3 && s[i + 1] === '不' && _words.has(s[i + 2] + (s[i + 3] || ''))) continue;
        const syl = _words.get(w);
        if (syl && _stealsHead(s, i, len, span, syl.split(' '))) continue;
        const owner = syl && len === 2 ? _grabOwner(s, i, w, span) : null;
        if (owner) {
          owned[i + 1] = owner;
          // 一处|长颈鹿: 떨어져 나온 处·行이 홀로는 chǔ·xíng으로 읽혀, 직함에서 읽던 음을 둔다
          if (w === '处长' || w === '行长') owned[i] = { w, p: syl.split(' ')[0], g: true };
          continue;
        }
        if (syl && GRAB_WORDS.has(w) && !(GRAB_KEEP[w] && GRAB_KEEP[w](s, i)) && _crosses(span, i, i + len) && syl.split(' ').some((r, k) => {
          const sp = span[i + k];
          return sp && sp[1] - sp[0] >= 2 && (sp[0] < i || sp[1] > i + len) && r !== _charReading(s, i + k) && !/5$/.test(r);
        })) continue;
        if (syl) {
          const parts = syl.split(' ');
          if (w === '地方' && isRegionDifang(s, i)) parts[1] = 'fang1';
          const tong = w === '同行' ? _tongHang(s, i) : null;
          if (tong) parts[1] = tong[0];
          const molecule = w === '分子' && !FENZI_MEMBER_BEFORE.test(s.slice(Math.max(0, i - 4), i).join(''));
          if (molecule) parts[0] = 'fen1';
          // 越看越上头·喝酒上头(빠져들다·취기가 오르다)는 shàngtóu. 上头有人·最上头(위쪽)은 단어 표의 경성
          if (w === '上头' && (has('很越太超真特挺易血酒', s[i - 1] || '') && !has('的有漂放摆写刻印', s[i + 2] || ''))) parts[1] = 'tou2';
          // 一个人·上个星期·那个人·当个처럼 단어 안에서도 수사·지시어·上·下·当 뒤의 양사 个는 경성(一个个·一个劲은 gè 그대로)
          if (parts.length === len && w.indexOf('一个劲') !== 0) for (let k = 1; k < len; k++) if (s[i + k] === '个' && parts[k] === 'ge4' && s[i + k + 1] !== '个' && has('一二两三四五六七八九十几半多每这那哪某上下当', s[i + k - 1])) parts[k] = 'ge5';
          // 끝 글자가 경성인 단어(生意·事情·做作)가 띄어쓰기 분할에서 다음 단어의 첫 글자를 가로챈 꼴(发生|意外·事|情况·做|作业)은 묶지 않는다 — 경성이 본음을 덮는다.
          // 단 这个·见过·说说처럼 끝 글자가 원래 경성인 양사 个·조사 过·겹친 동사는 분할이 这|个人으로 갈려도 경성이 맞아 그대로 묶는다.
          // 返还·归还(huán)도 같은 꼴로 往返|还是의 부사 还(hái)를 가로챈다
          // 东西打造·狮子层层: 앞 단어(东西·狮子) 끝 글자에서 시작하는 단어(西打·子层)가 그 글자의 경성을 덮는다 — 앞 덩어리의 끝 글자가 글자 읽기로 경성이면 그 글자로 시작하는 단어는 묶지 않는다
          // 단 孙子女의 子女처럼 띄어쓰기 단어이면서 끝이 다음 단어로 넘어가지 않는 말은 묶는다(穿着手工의 着手는 手工으로 넘어가서 막는다)
          if (len >= 2 && span[i] && span[i][0] < i && span[i][1] === i + 1 && /5$/.test(_charReading(s, i) || '') && parts[0] !== _charReading(s, i) && !(_loadWordSet() && _wordCost.has(w) && !(span[i + len - 1] && span[i + len - 1][1] > i + len))) continue;
          const tail = span[i + len - 1];
          const last = s[i + len - 1];
          const grab = tail && tail[0] === i + len - 1 && tail[1] > i + len;
          if (parts.length === len && grab && ((/5$/.test(parts[len - 1]) && last !== '个' && last !== '过' && last !== '子' && last !== s[i + len - 2]) || last === '还')) continue;
          if (parts.length === len) {
            // 띄어쓰기 분할과 엇갈린 단어는 읽기를 두고, 다음자(규칙이 있는 글자)이거나 글자 기본 읽기와 다른 글자에 밑줄을 단다(경성은 분할이 달라도 틀리지 않는 일이 많아 뺀다).
            // 市长江의 长처럼 가로챈 읽기가 기본 읽기와 같아도 틀릴 수 있어서 — 가로챘어도 사용자가 고칠 수 있게
            const sus = _crosses(span, i, i + len);
            // 紧张得手都·激动得手直: 分할까지 得手·地步로 묶으면 _crosses가 못 본다 — 글자 규칙이 de로 보는 地·得 머리 단어는 의심
            const lead = len >= 2 && (a[i] === '地' || a[i] === '得') && isHan(s[i - 1] || '') && _charReading(s, i) === 'de5' && parts[0] !== 'de5';
            // 분자·사람이 문맥에 달린 홀로 선 分子는 밑줄을 남긴다. 水分子·分子结构처럼 분자가 뻔한 꼴은 뺀다
            const unsure = molecule && !has('水高大小个', s[i - 1] || '') && !/^(?:结构|生物|量|式|层|间)/.test(s.slice(i + 2, i + 4).join(''));
            const shuMark = w === '数数' && parts[0] === 'shu3' && parts[1] === 'shu4' ? _shuWordMark(s, i, span) : -1;
            for (let k = 0; k < len; k++) out.push({ t: a[i + k], p: parts[k], han: true, src: 'word:' + w, g: k === 0 && owned[i] ? owned[i].g : k === shuMark || (unsure && k === 0) || (tong && tong[1] && k === 1) || (w === '胸闷' && k === 1) /* 사전은 mēn이지만 표기는 mèn도 흔하다 */ || _guessInWord(s, i + k, parts[k], sus || (lead && k === 0)) || (k === len - 1 && w.endsWith('把手') && has('松按握拉给捏端', s[i + len] || '')) }); // 把手握紧·门把手松了: 손잡이인지 손인지 못 가르는 자리
            hit = len;
            break;
          }
        }
      }
      if (hit) { i += hit; continue; }
      // AABB 중첩(干干净净): 단어 표가 못 잡았고 AB(干净)가 표에 있을 때만 A·A를 AB의 A 읽기로 맞춘다.
      // 첫 글자가 다음자인 중첩어는 글자 읽기로는 갈리기 때문 — B는 경성이면 글자 읽기를 그대로 둔다(家家户户처럼 AB가 없으면, 父父子子처럼 B의 글자 읽기가 경성이면 건드리지 않음)
      if (i + 3 < end && s[i] === s[i + 1] && s[i + 2] === s[i + 3] && s[i] !== s[i + 2] && !/5$/.test(_charReading(s, i + 2) || '')) {
        const ab = (_words.get(s[i] + s[i + 2]) || '').split(' ');
        if (ab.length === 2 && ab[0]) {
          const b = /5$/.test(ab[1]) ? null : ab[1];
          const aabb = 'word:' + s[i] + s[i + 2];
          out.push({ t: a[i], p: ab[0], han: true, src: aabb, g: false }, { t: a[i + 1], p: ab[0], han: true, src: aabb, g: false },
            { t: a[i + 2], p: b || _charReading(s, i + 2), han: true, src: aabb, g: false }, { t: a[i + 3], p: b || _charReading(s, i + 3), han: true, src: aabb, g: false });
          i += 4;
          continue;
        }
      }
      if (owned[i]) {
        out.push({ t: a[i], p: owned[i].p, han: true, src: 'word:' + owned[i].w, g: owned[i].g });
        i++;
        continue;
      }
      // g(추측): 단어 표가 못 잡은 다음자 — 앞뒤 글자 규칙이나 글자 기본 읽기에 맡긴 자리. 화면에서 옅은 밑줄로 보인다.
      const pick = TRAD_PICK[a[i]] ? [TRAD_PICK[a[i]], 'rule:' + a[i]] : a[i] === '乾' && s[i] === '干' ? [_isQian(s, i) ? 'qian2' : 'gan1', 'rule:乾'] : a[i] === '幹' ? ['gan4', 'rule:幹'] : s[i] === '为' ? _weiScore(s, i, _charPick(s, i)) : s[i] === '得' ? _deScore(s, i, _charPick(s, i)) : _charPick(s, i);
      const p = pick[0]; // 乾了一杯처럼 단어에 안 걸려도 gān(干의 기본 읽기는 gàn). 번체 幹은 늘 gàn(幹細胞·能幹)
      out.push({ t: a[i], p, han: true, src: pick[1], g: pick[1].startsWith('score:') || _guessDefault(s, a, i, p, span) });
      i++;
    }
    // 单一·统一·一对一처럼 띄어쓰기 단어(2자+)의 끝 글자인 一는 수를 센 본음 yī라 성조 변화를 하지 않는다(_sandhi가 본다).
    // 단 唯一一个·唯一一座처럼 一一로 묶여도 뒤가 양사면 一个·一座의 一라 뺀다
    let pos = 0;
    out.forEach((t) => {
      const n = Array.from(t.t).length;
      const sp = span[pos];
      const measureNext = s[pos - 1] === '一' && isHan(s[pos + 1] || ''); // 唯一一次·唯一一家: 단어 끝 一 뒤의 一는 양사 목록과 상관없이 수사(변조한다)
      if (t.han && s[pos] === '一' && sp && sp[1] === pos + 1 && sp[1] - sp[0] >= 2 && !measureNext && !(s[pos - 1] === '同' && has(TONG_YI_NEXT, s[pos + 1] || ''))) t.wf = true;
      pos += n;
    });
    return out;
  }

  // 밑줄(g) 판정 — 읽기를 정한 뒤 "확인할 자리인가"만 따로 묻는다. 두 함수가 같은 말을 달리 세지 않게 한곳에 모았다.
  // 단어 안의 글자: 띄어쓰기 분할과 엇갈려 가로챘을 수 있는 단어(flagged)의 글자 중, 경성이 아니고
  // 글자 기본 읽기와 다르거나 다음자(규칙 있는 글자)인 것. 경성은 분할이 달라도 틀리지 않는 일이 많아 뺀다.
  // 发展为了는 wèile(~를 위해)와 wéi le(~이 되었다)가 둘 다 흔하다
  const _developWeiLe = (s, i) => s[i] === '为' && s[i + 1] === '了' && s[i - 2] === '发' && s[i - 1] === '展';
  function _guessInWord(s, i, p, flagged) {
    if (_developWeiLe(s, i)) return true;
    // 中标津町: 中标(zhòng)이 일본 지명 앞 글자를 가져갔을 수 있다. 中标津贴가 있어 읽기는 두고 밑줄만
    if (s[i] === '中' && p === 'zhong4' && /^中[一-鿿]{0,3}町/.test(s.slice(i, i + 5).join(''))) return true;
    // 有为朋友两肋插刀: "~를 위해"일 수 있는데 뒤 동사가 목록 밖 — 읽기는 두고 밑줄만
    if (s[i] === '为' && s[i - 1] === '有' && /^(?:朋友|孩子|家人|父母|百姓|老人|兄弟|战友|亲人)/.test(s.slice(i + 1, i + 3).join(''))) return true;
    // 提升为准将: 준장 단어가 분할(为准|将)과 엇갈려 표시되지만 为准을 풀어 읽은 jiàng은 확실하다
    if (s[i] === '将' && s[i - 1] === '准' && s[i - 2] === '为' && !_yiWeiZhun(s, i - 2)) return false;
    // 곧고 세다(jìng)는 드문 뜻이고, 劲 + 直일 수 있다
    if (s[i] === '劲' && s[i + 1] === '直' && p === 'jing4') return true;
    if (s[i] === '朝' && p === 'zhao1' && _maybeChaoyang(s, i)) return true;
    if (s[i] === '着' && p === 'zhao2' && s[i - 1] === '烧' && s[i + 1] === '火' && s[i + 2] !== '了') return true;
    return flagged && !/5$/.test(p) && (p !== _charReading(s, i) || (!!RULES[s[i]] && NO_MARK.indexOf(s[i]) < 0));
  }
  // 규칙이 못 정한 中了·中过: 목적어 목록 밖(中了一下)은 zhòng일 수 있어 밑줄만. 中은 NO_MARK라 따로 건다. 之中·其中과 뒤가 zhōng이 확실한 말은 뺀다
  const _openZhong = (s, i, p) => s[i] === '中' && p === 'zhong1' && has('了过', s[i + 1] || '') && !has('之其', s[i - 1] || '')
    && !/^(?:了(?:解|结|然|无|不起)|过(?:半|去|于|程|多|度|渡|来|境|氧))/.test(s.slice(i + 1, i + 4).join(''));

  // 단어 표가 못 잡아 글자 읽기(규칙·기본)에 맡긴 글자.
  // 규칙이 걸린 글자는 맞을 가능성이 높아도 밑줄을 단다 — 밑줄이 있어야 틀렸을 때 바로 눌러 고칠 수 있다.
  // 단 NO_MARK는 7만 문장 대조에서 99% 넘게 맞아 밑줄이 확인할 거리만 늘리던 글자라 뺀다.
  // 当然·应该·当局처럼 띄어쓰기 단어(2자+) 안에서 글자 기본 읽기로 읽힌 다음자는 밑줄을 달지 않는다 — 읽기 단어 표가 기본 읽기와 같은 단어를 빼서
  // 이런 자리가 늘 규칙으로 넘어와 밑줄이 붙었다(정답 자료 968곳 중 99.3% 맞음). 得는 得到가 묶여 看得到·想得到(de)를 숨겨서 뺀다
  function _guessDefault(s, a, i, p, span) {
    const c = s[i];
    if (_sideMark(s, i, p)) return true;
    const inSureWord = c !== '得' && span[i] && span[i][1] - span[i][0] >= 2 && p === _chars.get(c);
    if (inSureWord || a[i] === '幹') return false;
    if ((c === '为' && p === 'wei4' && _weiPurposeSure(s, i)) || (c === '地' && p === 'de5' && _liluoDe(s, i)) || (c === '场' && _eventChang(s, i) === 'chang2')) return false; // 규칙이 꼴로 확정한 자리는 밑줄 없이
    if (_openZhong(s, i, p) || _openPlant(s, i, p)) return true;
    if (_weakDefault(s, i, span)) return true;
    if (!RULES[c] || _sureReading(s, a, i) || NO_MARK.indexOf(c) >= 0) return false;
    if ((c === '着' || c === '著') && p === 'zhe5' && !has('找猜买见', s[i - 1] || '')) return false;
    return (NO_MARK_READ[c] || []).indexOf(p) < 0
      || (c === '还' && has('了给回到你我他她它，、；：,', s[i + 1] || ''))
      || (c === '冲' && (!isHan(s[i + 1] || '') || has('的了啊呢劲', s[i + 1])));
  }

  // 挨(당하다·견디다 ái)와 挨(가까이·차례로 āi). 挨了는 옮겨 가거나 닿는 말(挨了过来·挨了挨)만 빼면 당한 일이다.
  // 挨老师批评처럼 사람이 끼면 挨个批评·挨家训(차례로)과 꼴이 같아, 차례를 세는 말로 시작하면 뺀다
  const AI_HIT = '(?:枪(?!手)|槍|刀|棍|鞭|拳|巴掌|耳光|嘴巴|板子|闷棍|重拳|踢|踹|冻|凍|宰|炸|淋|雨淋|砸|处分|處分|教训|欺负|收拾|饿|餓|打|骂|罵|揍|批(?!发)|训(?!练)|罚)';
  const AI_SUFFER = new RegExp('^(?:'
    + '了(?![挨过過上来來近边邊]|个[儿遍])'
    + '|[过過](?:[一两几好多]|不少|' + AI_HIT + ')'
    + '|的?[一两兩几幾三](?:顿|頓|[拳脚腳刀枪槍棍鞭针針锤]|巴掌|耳光|板子|闷棍)'
    + '|的?' + AI_HIT
    + '|(?![个個家门門户戶次屋桌班着著近边邊肩排村校])(?:(?!着|坐|站|睡|住|靠|近)[一-鿿]){1,4}(?:批评|批評|骂|罵|训(?!练)|揍|处分)'
    + ')');
  const _suffers = (s, i) => (s[i - 1] === '难' && !has('着近边上', s[i + 1] || '')) || AI_SUFFER.test(s.slice(i + 1, i + 12).join(''));

  const KAN_CHILD = /^(?:一下|一会儿?|会儿|着|好)(?:个|我的)?孩子(?![们的])/;
  // 帮我看一下孩子。: 帮·替가 있고 절이 孩子에서 끝나야 돌봐 달라는 말이다(帮我看一下孩子是不是发烧는 kàn)
  const _kanHelp = (s, i) => /[帮替][^，。；！？,.;!?]{0,3}$/.test(s.slice(Math.max(0, i - 5), i).join(''))
    && /^(?:一下|一会儿?|会儿|着|好)?(?:个)?孩子(?:吧|好吗|行吗)?(?:[，。；！？,.;!?]|$)/.test(s.slice(i + 1, i + 12).join(''));

  const HAO_HABIT = /^(?:喝(?:酒|茶|两杯|一杯|几杯)|赌|管闲事|管别人|打(?:扮|牌|麻将|架|抱不平)|说(?:大话|闲话|谎|笑)|吃(?:甜|辣|零食|肉|懒)|看(?:书|戏|热闹)|玩(?:牌|手机|游戏)|占便宜|凑热闹|吹牛|抬杠|挑毛病|出风头|交朋友|读书|面子)/;
  // 읽기는 그대로 두고 밑줄만 다는 자리. 절 첫머리 为+수는 "~이다"(，为2019年以来最高水平)와 "~를 위해"(，为2026赛季画上句点)가 둘 다 흔해 읽기를 못 정한다.
  // 花都는 보통말(花都开了) dōu로 읽되, 뒤가 꽃이 하는 동사가 아니면 광저우 花都(dū)일 수 있다
  function _sideMark(s, i, p) {
    const c = s[i];
    // 主要为·则为에서 "~이다"인지 "~해 주다"인지 못 정한 자리
    if (c === '为' && p === 'wei4' && _weiLead(s, i) && !WEI_DO.test(_weiClause(s, i))) return true;
    if ((c === '没' || c === '沒') && p === 'mei2' && _maybeFlood(s, i)) return true;
    if (c === '神' && p === 'shen2' && _looksLively(s, i)) return true;
    if (c === '家' && s[i - 1] === '人' && _renJia(s, i)[1]) return true;
    // 他好喝酒(즐기다 hào)와 你先走我好喝酒(~하기 좋게 hǎo)는 꼴이 같다
    if (c === '好' && p === 'hao3' && HAO_HABIT.test(s.slice(i + 1, i + 5).join('')) && /(?:[我你他她们]|平时|从小|一向|向来|生性|天生|特别)$/.test(s.slice(Math.max(0, i - 2), i).join(''))) return true;
    // 看一下孩子는 돌보다(kān)·살펴보다(kàn)가 문맥에 달려, 帮·替로 확정한 자리가 아니면 읽기를 두고 밑줄만
    if (c === '看' && KAN_CHILD.test(s.slice(i + 1, i + 8).join('')) && !_kanHelp(s, i)) return true;
    // 以邮戳为准将…: 为准(wéizhǔn) + 将인지 为 + 准将인지 꼴로 다 못 가른다
    if (c === '将' && s[i - 1] === '准' && s[i - 2] === '为' && _yiWeiZhun(s, i - 2)) return true;
    // kǎ로 남은 卡在는 카드인지 '걸리다'인지 앞 글자 목록으로는 끝이 없어 밑줄만. 银行卡처럼 사전 단어에 묶인 卡는 카드라 뺀다
    if (c === '卡' && p === 'ka3' && s[i + 1] === '在' && _segAt(s, i)[0] === i) return true;
    // 打印机卡纸는 qiǎ지만 kǎ도 구어에 흔하고 卡纸(판지)는 kǎ라 밑줄만
    if (c === '卡' && s[i + 1] === '纸' && (s[i + 2] === '了' || has('又机总老', s[i - 1] || ''))) return true;
    // 这孩子好哭(잘 운다 hào)와 "정말 울고 싶게 만든다"(hǎo)는 꼴로 못 가른다. 正好·最好처럼 앞말에 붙은 好는 뺀다
    if (c === '好' && s[i + 1] === '哭' && _segAt(s, i)[0] === i) return true;
    if (c === '为' && i > 0 && !isHan(s[i - 1]) && WEI_RECORD.test(s.slice(i + 1, i + 30).join('')) && !WEI_RECORD_SURE.test(s.slice(i + 1, i + 30).join(''))) return true;
    if (_developWeiLe(s, i)) return true;
    // 一个样本名一行(háng)과 一言一行(xíng)은 꼴이 겹쳐 밑줄만
    if (c === '行' && s[i - 1] === '一' && !has('言干', s[i - 2] || '') && !isHan(s[i + 1] || '') && /(?:每|一个)[^，。；！？,.;!?]{0,6}一$/.test(s.slice(Math.max(0, i - 10), i).join(''))) return true;
    // 分别为 + 동작 문장(妈妈分别为每个人做早餐)은 了·着·过가 없어도 wèi일 수 있다. 값을 나열하는 꼴(和·与·及·、·숫자, 뒤가 ：로 끊기는 목록)이 아니면 읽기는 두고 밑줄만
    if (c === '为' && p === 'wei2' && s[i - 1] === '别' && s[i - 2] === '分' && (c => /[一-鿿]{2}/.test(c) && !/[和与及、0-9０-９]/.test(c))(/^[^，。；：！？,.;:!?]*/.exec(s.slice(i + 1, i + 40).join(''))[0])) return true;
    if (c === '为' && p === 'wei2' && _openQty.has(s) && _openQty.get(s).has(i)) return true;
    // 实为革命党除一大奸(wèi): 实为의 대부분은 "실은 ~이다"라 wéi로 두되, 为 + 대상 + 동사가 오는 꼴만 밑줄
    if (c === '为' && p === 'wei2' && s[i - 1] === '实' && /^[^，。；！？,.;!?]{1,6}?(?:除|做|办|谋|救|保|护|争|求|想|写|修|买|送|抓|管|治|防|惩|打|帮|助|服务|提供|出力|效劳|牺牲)/.test(s.slice(i + 1, i + 14).join(''))) return true;
    if (c === '为') return i > 0 && !isHan(s[i - 1]) && (has(WEI_NUM_NEXT, s[i + 1] || '') || (has('-−－负', s[i + 1] || '') && has(WEI_NUM_NEXT, s[i + 2] || '')));
    // 流了点血·流了不少血: xuè(문어)도 xiě(구어)도 통해 읽기는 두고 밑줄만
    if (c === '血') return p === 'xue4' && /流[了过]?[一点些几不很好多大]/.test(s.slice(Math.max(0, i - 4), i).join(''));
    if (c === '都') return p === 'dou1' && s[i - 1] === '花' && !has('开谢落凋枯败萎蔫长', s[i + 1] || '');
    return false;
  }

  // 규칙이 걸린 글자라도 읽기가 사실상 정해진 자리는 밑줄을 달지 않는다 — 밑줄이 넘치면 의심 표시의 값어치가 떨어진다.
  // 了는 NO_MARK라 여기까지 오지 않는다(거의 다 조사 le, liǎo 자리는 규칙이 읽는다). 切: 반대로 qiè가 확실한 말(亲切·切记·一切·감탄사 切！)만 빼고 남겨,
  // 목록 밖의 '자르다' 切(切蛋糕·切了)가 틀려도 숨지 않게 한다.
  function _sureReading(s, a, i) {
    const p = s[i - 1] || '';
    const n = s[i + 1] || '';
    if (s[i] === '看') return _kanHelp(s, i);
    if (s[i] === '切') return has('亲密迫确贴恳深急殷反热一', p) || has('记实身', n) || (!isHan(p) && !isHan(a[i + 1] || ''));
    return false;
  }

  // 표기에 나타나는 성조 변화: 不(bu4) 뒤 4성 → 2성, 一(yi1) 뒤 4성·경성 → 2성·1·2·3성 → 4성. 순서·서수·단어 끝의 一는 그대로 둔다.
  // 初一(음력 초하루)처럼 一이 서수·순서 뒤면 본음 yī
  const YI_KEEP_PREV = '第初十百千万零二三四五六七八九〇唯统同之';
  // 同一条·同一件·同一天은 一가 양사·시간어 앞이라 변조한다(同一性처럼 단어 끝은 yī 유지)
  const TONG_YI_NEXT = '条件片个张种样位项次座家批场所天时类';
  const keepYiPrev = (prev, next) => has(YI_KEEP_PREV, prev) && !(prev === '同' && has(TONG_YI_NEXT, next));
  // 合不来·聊不来(마음이 안 맞다). 뒤에 말이 이어지는 不来(会谈不来参加)와 场合·到处 + 不来는 뺀다
  const _getAlong = (tokens, i) => {
    const t = (k) => (tokens[k] && tokens[k].han ? tokens[k].t : '');
    return has('合处聊谈', t(i - 1)) && t(i + 1) === '来' && (!t(i + 2) || has('的了', t(i + 2))) && !has('场場配结联集组符综适整会到别何各此一', t(i - 2) || ' ');
  };
  const BU_VERB_PREV = '唱挤睡看听想记买吃做拿找说写读搆参赶爬跑走进出回吃玩赢打做听学懂演背洗擦晒看认猜算数查找晾拧烘烤';
  const BU_COMP_NEXT = '着到起见得透懂清好完住下出过上开黑动成掉干进回';
  const YI_KEEP_NEXT = '月日号〇一二三四五六七八九';   // 숫자를 이어 읽는 一九九八年은 yī 유지
  // 요일 星期一·周一·礼拜一의 一는 "하나"가 아니라 서수라 yī 그대로. 每周一次·这周一直·学期一般처럼 뒤가 "하나" 쪽이면 변조한다.
  const YI_DAY_PREV = '期周週拜';
  const YI_NOT_DAY_NEXT = '次个些点回天年遍起样半共度直定般旦边切';
  // 假期一下처럼 期가 星期가 아닌 말은 "하나"라서 期는 앞이 星일 때만 본다
  // 一是…二是…(첫째)는 문장 중간(他一是不愿意)에도 흔하고, 一 바로 뒤 是를 yí로 읽는 말은 없다(统一是·唯一是도 yī) — 위치와 상관없이 yī
  const isYiEnum = (prev, next) => next === '是';
  const isYiDay = (prev, next, pprev) => has(YI_DAY_PREV, prev) && (prev !== '期' || pprev === '星') && !has(YI_NOT_DAY_NEXT, next);
  // 三比一(경기 점수)의 一는 수 그대로 yī. 比一比·比一下는 앞이 숫자가 아니라 해당 없음
  const isYiScore = (prev, pprev) => prev === '比' && has('零〇一二三四五六七八九十', pprev);
  // 一一对应·一一列举·被一一还原(하나하나)의 둘째 一도 yī. 唯一一个·统一一下처럼 앞 一가 단어 끝이거나 뒤가 양사면 둘째 一는 수사라 변조한다
  const isYiYi = (prev, next, pprev) => prev === '一' && !has('唯统单同', pprev) && next !== '个' && !MEASURE_CH.has(next);
  // A不A·V一V의 가운데 글자인가. 一滴一滴(앞앞이 一)·如同|不同(앞 글자가 앞 단어의 끝)·时不时(굳은 말)은 아니다.
  function _neutralMid(tokens, i) {
    const pp = tokens[i - 2];
    if (pp && pp.han && pp.t === '一') return false;
    const t2s = (x) => _t2s.get(x) || x;
    const a = t2s(tokens[i - 1].t);
    const b = t2s(tokens[i + 1].t);
    if (!_loadWordSet()) return true;
    if (_wordCost.has(a + t2s(tokens[i].t) + b)) return false;
    // 还要不要·就是不是처럼 앞앞 글자가 부사면 pp+a는 단어여도 A不A다(如同|不同의 同은 부사가 아님)
    if (pp && pp.han && !has('还又也就都才再', pp.t) && _wordCost.has(t2s(pp.t) + a)) return false;
    // 数一数二·不得了처럼 가운데 글자를 품은 3~4글자 사전 단어(앞뒤로 한 글자씩 넓힌 창)는 사전 읽기를 존중한다
    for (let s = i - 2; s <= i; s++) for (let e = i; e <= i + 2; e++) {
      if (e - s < 2 || (s === i - 1 && e === i + 1)) continue;
      let w = '';
      for (let k = s; k <= e && w !== null; k++) w = tokens[k] && tokens[k].han ? w + t2s(tokens[k].t) : null;
      if (w && _wordCost.has(w)) return false;
    }
    return true;
  }
  // 搬不动·吃不了·拿不起처럼 목록(BU_VERB_PREV) 밖 동사의 가능보어 不. 不를 뺀 V+C가 단어(搬动·拿起)이거나 了가 liǎo로 읽힌 자리만 본다 —
  // 身体不好·天气不好처럼 앞이 명사면 V+C가 단어가 아니라 걸리지 않는다. 앞이 부사·대명사이거나 X不가 단어(要不·从不·并不)면 제외
  function _vBuC(prevT, nxt, nn) {
    const t2s = (x) => _t2s.get(x) || x;
    const v = t2s(prevT.t), c = t2s(nxt.t);
    if (has('我你他她它们谁这那也都就还又并绝决从可很太真最更挺倒却才再总只是', v)) return false;
    if (!_loadWordSet() || _wordCost.has(v + '不') || _words.has(v + '不')) return false;
    if (c === '了') return nxt.p === 'liao3';
    // 弄不明白·分不清楚: 두 글자 보어 明白·清楚는 단어 목록에 弄明白·分清이 없어 동사 목록으로 본다(问题不清楚처럼 앞이 명사면 해당 없음)
    const c2 = nn && nn.han ? t2s(nn.t) : '';
    if ((c + c2 === '明白' || c + c2 === '清楚') && has(BU_VERB_PREV + '弄搞分讲问闹摸理', v)) return true;
    return has(BU_COMP_NEXT + '来去起回', c) && (_wordCost.has(v + c) || _words.has(v + c));
  }
  // 铁一中学·在一中上学: 학교 이름의 서수 一(第一)는 변조 없이 yī. 两罚一中(농구)과 갈리도록 앞이 罚·수량이 아닐 때만, 中가 단어(中学生)에 묶이지 않고 뒤가 学(一中学)이거나 在·考上 + 一中 + 上学 꼴일 때만
  function _isSchoolYi(prevT, nxt, nn) {
    if (nxt.t !== '中' || nxt.src !== 'default' || !nn || !nn.han || !prevT || !prevT.han) return false;
    if (has('罚一二两三四五六七八九十几每这那某个所', prevT.t)) return false;
    return nn.t === '学' || (has('在到进考上', prevT.t) && has('上读毕就念', nn.t));
  }
  // 一审(1심)·一季度(1분기)·一季报는 서수라 yī. 资料一审·一审查(한번 살피다)와 每一季度·上一季度·一季度一次(한 분기)는 변조한다.
  const YI_TRIAL_NEXT = '判认宣无以被法中时后结阶仍地裁的维开当获庭和与及';
  const YI_TRIAL_END_PREV = '经服持销对在';
  const YI_ONE_QUARTER_PREV = '每这那上下任某哪另整前后近去新';
  // 一等奖(1등)은 정한 꼴만 yī — 等一等·一等就是半天·高人一等은 "한 번·한 등급"이다. 一等车·一等公은 一等车来·一等公布가 가로채져 넣지 않는다.
  const YI_GRADE_NEXT = '奖功舱座品兵';
  const YI_GRADE_WORDS = new Set(['秘书', '车厢', '荣誉', '子爵', '男爵', '伯爵']);
  // 一线(현장·1선)도 정한 꼴만 yī — 기본을 yī로 두면 命悬一线·两点一线·"A–B一线"(잇는 선)·一线生机까지 바뀐다.
  // 뒤에 현장어나 "톱급" 말(一线明星·一线大城市)이 오거나, 문장부호·的 앞이면서 앞 글자가 奔赴·抗疫·基层처럼 현장 쪽일 때(또는 앞에 한자가 없을 때)다.
  const YI_FRONT_WORDS = new Set(['城市', '员工', '医护', '医务', '医生', '医卫', '医疗', '人员', '工作', '工人', '干部', '品牌', '岗位', '作战', '党员', '防控', '防汛', '防护', '指挥', '指战', '战士', '职工', '记者', '民警', '教师', '服务', '生产', '明星', '男星', '女星', '歌星', '演员', '艺人', '艺员', '卫视', '柜台', '女主', '大城', '大牌']);
  const YI_FRONT_END_PREV = '赴入守根沉战线控层贫救治作前向区援扶务产场疫';
  // 在·到는 命悬在一线·排在一线·串到一线(한 줄)에도 붙어, 그 앞이 坚守·奋战·下沉 같은 현장 동사이거나 절 첫머리일 때만 받는다
  const YI_FRONT_ZAI_PREV = '战守斗冲作沉根身奋入';
  // 基层一线·斗争一线처럼 앞 두 글자가 현장말이면 뒤에 무엇이 와도 yī. 抗疫一线希望·深入一线天처럼 뒤가 "한 줄기" 쪽이면 뺀다.
  // 지명(武汉一线)은 "A–B一线"(잇는 선)과 안 갈려 넣지 않는다
  const YI_FRONT_SITES = new Set(['基层', '斗争', '防控', '攻坚', '抗疫', '疫情', '深入', '临床', '重大', '防疫', '扶贫', '救灾', '奔赴', '抗战', '抗洪', '投身']);
  const YI_THREAD_NEXT = '生希曙光阳亮微转天之';
  // 一级响应·一级保护(1급)도 정한 꼴만 yī. 高一级·县一级·上一级(한 단계, ~급 단위)은 뒤 말이 같아도 "한 급"이라 앞 글자로 뺀다.
  // 同一级别은 同一이 먼저라 여기와 상관없이 yī다
  const YI_LEVEL_WORDS = new Set(['响应', '应急', '保护', '学科', '战斗', '战备', '公路', '博物', '巡视', '谋杀', '致癌', '教授', '教师', '演员', '上将', '方程', '行政', '政区', '历史', '古迹', '文物', '红星', '解放', '国旗', '勋章', '授权', '博士', '硕士', '抗体', '产业', '口岸', '民用', '批发', '缓存']);
  const YI_LEVEL_NOT_PREV = '上下高低县省市区州乡镇村央这那哪每升次';
  // 一五一十(차근차근)는 숫자 나열이 아니라 한 말이라 두 一 모두 변조한다(yì wǔ yì shí). YI_KEEP_NEXT의 五가 숫자로 오해하는 것을 막는 예외
  function _isYiWuYiShi(tokens, i) {
    const w = (a) => tokens.slice(a, a + 4).map((x) => x.t).join('');
    return w(i) === '一五一十' || (i > 1 && w(i - 2) === '一五一十');
  }
  function _isOrdinalYi(tokens, i) {
    const at = (k) => (tokens[k] && tokens[k].han ? _t2s.get(tokens[k].t) || tokens[k].t : '');
    const prev = at(i - 1), head = at(i + 1), tail = at(i + 2);
    // 一楼(1층)는 yī. 这一楼·上一楼·一楼层·一楼盘은 "한 채·한 층 위"라 변조한다. 一层·一班은 "한 겹·한 편"이 대부분이라 넣지 않는다
    if (head === '楼' && !has('这那每同某哪任另整上下', prev) && !has('层盘栋座房市宇阁台难一', tail)) return true;
    if (head === '的' && prev === '等' && at(i - 2) === '一' && at(i - 3) !== '等') return true; // 一等一的(일류)의 둘째 一
    if (head === '审') return tail ? has(YI_TRIAL_NEXT, tail) : !prev || has(YI_TRIAL_END_PREV, prev);
    if (head === '级') return !has(YI_LEVEL_NOT_PREV, prev) && YI_LEVEL_WORDS.has(tail + at(i + 3));
    if (head === '线') {
      if (tail === '队' || YI_FRONT_WORDS.has(tail + at(i + 3))) return true;
      if (YI_FRONT_SITES.has(at(i - 2) + prev) && !(tail && has(YI_THREAD_NEXT, tail))) return true;
      if (tail && tail !== '的') return false;
      if (prev === '在' || prev === '到') return !at(i - 2) || has(YI_FRONT_ZAI_PREV, at(i - 2));
      return !prev || has(YI_FRONT_END_PREV, prev);
    }
    if (head === '等') return prev !== '等' && ((tail === '一' && at(i + 3) === '的') || has(YI_GRADE_NEXT, tail) || YI_GRADE_WORDS.has(tail + at(i + 3)));
    if (head !== '季' || has(YI_ONE_QUARTER_PREV, prev)) return false;
    if (tail === '报') return at(i + 3) !== '道';
    return tail === '度' && !(at(i + 3) === '一' && at(i + 4) === '次');
  }
  // 大一号的·小一号的는 "한 치수"라 변조한다(yí hào). 加大一号线·大一号召·北大一号楼는 뒤가 的나 문장 끝이 아니거나 앞이 학교 이름이다
  function _isSizeYi(tokens, i) {
    const at = (k) => (tokens[k] && tokens[k].han ? _t2s.get(tokens[k].t) || tokens[k].t : '');
    const size = at(i - 1) === '了' ? at(i - 2) : at(i - 1);
    return at(i + 1) === '号' && (size === '大' || size === '小') && !has('北科重清复师', at(i - 2)) && has('的鞋', at(i + 2));
  }
  function _sandhi(tokens) {
    for (let i = 0; i + 1 < tokens.length; i++) {
      const cur = tokens[i];
      const nxt = tokens[i + 1];
      if (!cur.han || !nxt.han || !nxt.p) continue;
      const tone = nxt.p.charAt(nxt.p.length - 1);
      const prevT = i > 0 ? tokens[i - 1] : null;
      // 数一数二는 사전이 shǔ yī shǔ èr — 단어 표에 없어 경성·변조로 흘러가지 않게 yī로 고정한다
      if (cur.t === '一' && cur.p === 'yi1' && prevT && prevT.t === '数' && nxt.t === '数' && tokens[i + 2] && tokens[i + 2].t === '二') { cur.p = 'yi1'; continue; }
      // A不A·V一V(行不行·要不要·看一看): 가운데 不·一는 경성. 二零一零年처럼 숫자 사이의 一는 제외
      if ((cur.t === '不' || cur.t === '一') && prevT && prevT.han && prevT.t === nxt.t && !(cur.t === '一' && has('零〇二三四五六七八九十', prevT.t)) && (cur.p === 'bu4' || cur.p === 'yi1') && _neutralMid(tokens, i)) { cur.p = cur.t === '不' ? 'bu5' : 'yi5'; continue; }
      // 睡不着·记不得·想不起来·搆不到(동사 + 不 + 결과보어)의 不는 경성. 他不到·我不起처럼 앞이 동사가 아니면 해당 없음
      // 数学不好·今天不下雨·早上不来처럼 앞 두 글자가 명사(学·天·上·在 꼴)면 동사+보어가 아니다. 联系不上·代表不了처럼 동사성 명사는 품사 표가 n으로 뭉쳐 있어 이 네 글자로만 건다
      // 小说不好看·听说不好买처럼 不好 + 동사(~하기 좋지 않다)는 가능보어가 아니다. 想不好用哪个(정하지 못하다)만 경성
      if (cur.t === '不' && (cur.p === 'bu4' || cur.p === 'bu2') && prevT && prevT.han && !(nxt.t === '好' && prevT.t !== '想' && tokens[i + 2] && tokens[i + 2].han && has('看听吃玩喝买卖用写走办找受闻使弄搞住', tokens[i + 2].t)) && !(has('学天上在', prevT.t) && i > 1 && tokens[i - 2].han && _wordPos && _wordPos.get(tokens[i - 2].t + prevT.t) === 'n') && ((has(BU_VERB_PREV, prevT.t) && has(BU_COMP_NEXT, nxt.t)) || _vBuC(prevT, nxt, tokens[i + 2]) || _getAlong(tokens, i))) { cur.p = 'bu5'; continue; }
      if (cur.t === '不' && cur.p === 'bu4' && tone === '4') cur.p = 'bu2';
      else if (cur.t === '一' && cur.p === 'yi1' && !cur.wf && _isSchoolYi(prevT, nxt, tokens[i + 2])) continue;
      else if (cur.t === '一' && cur.p === 'yi1' && !cur.wf && _isOrdinalYi(tokens, i)) continue;
      else if (cur.t === '一' && cur.p === 'yi1' && !cur.wf) {
        const prev = i > 0 ? tokens[i - 1].t : '';
        if (!_isYiWuYiShi(tokens, i) && (isYiEnum(prev, nxt.t) || keepYiPrev(prev, nxt.t) || (has(YI_KEEP_NEXT, nxt.t) && !_isSizeYi(tokens, i)) || (nxt.t === '零' && tokens[i + 2] && has('零〇一二三四五六七八九', tokens[i + 2].t)) || isYiDay(prev, nxt.t, i > 1 ? tokens[i - 2].t : '') || isYiScore(prev, i > 1 ? tokens[i - 2].t : '') || (isYiYi(prev, nxt.t, i > 1 ? tokens[i - 2].t : '') && !tokens[i - 1].wf))) continue; // 星期一|一度처럼 앞 一가 단어 끝이면 둘째 一는 새 말의 첫 글자
        cur.p = tone === '4' || tone === '5' ? 'yi2' : 'yi4';
      }
    }
  }

  // 단음절 동사를 겹치면 둘째 글자는 경성(看看 kànkan·想想 xiǎngxiang) — 중국어 사전(现代汉语词典 계열)·교재의 표기 관행이다. pypinyin 정답 파일은 본음이라 일부러 다르다.
  // AA 전체에 걸면 常常·天天·慢慢·画画(동사+목적어)까지 바뀌어 동사만 적는다. 等等("등등" děngděng)·点点·分分·念念(念念不忘)·数数(shǔshu는 사전)는 글자만으로 안 갈리고,
  // 站站·管管·踢踢는 뉴스에서 车站站长·铁管管模·批踢踢(PTT) 쪽이라 뺐다.
  const REDUP_VERBS = new Set(Array.from('看说试尝想听问走坐写读学找玩聊帮摸闻查劝练考歇笑动谈讲猜逛瞧改换洗擦记认选搬唱跳跑送拍摇翻晒扫修弄搞带借挑抱吹按挤闯拼评理用做吃喝睡躺瞅碰打算量'));
  // 看看书·聊聊天은 분할이 看|看书로 갈려도 겹친 동사다. 목록 밖(问问题·玩玩具·考试试题)은 두 단어라 본음.
  const REDUP_VO = new Set(['看书', '看病', '听课', '写字', '唱歌', '跳舞', '洗澡', '聊天', '读书', '说话', '走路', '吃饭', '喝水', '睡觉', '喝酒', '喝茶', '讲话', '摇头', '打包', '跑腿', '晒太阳']);
  // 走走停停·说说笑笑·蹦蹦跳跳는 겹친 동사가 아니라 AABB 굳은 말. 看看妈妈의 妈妈는 해당 없게 뒤쪽 글자를 적는다.
  const REDUP_PAIR = new Set(['停停', '笑笑', '闹闹', '唱唱', '跳跳', '打打', '说说', '蹦蹦', '吵吵', '偷偷', '摔摔', '挨挨', '搂搂', '跌跌', '单单', '喝喝', '吃吃', '补补', '改改', '修修', '涂涂', '抄抄', '写写', '晃晃', '索索', '真真', '画画']);
  // 앞뒤 글자로 두 말이 겹친 자리 — 분할이 못 가르는 것(博物学|学报·大写|写下来·参选|选区·村改|改出)과 이름(笑笑生·跑跑卡丁车·企查查), 摇摇欲坠, 免洗|洗手液. 学学는 명사 쪽이 압도적이라 동사가 확실한 뒤 글자만 받는다
  const REDUP_NOT = {
    '学': (p, n) => isHan(n) && !has('你我他她别吧', n), '写': (p) => has('大描填书编撰', p), '选': (p) => has('参败当落初大竞补入', p),
    '改': (p, n) => n === '出', '用': (p, n) => p === '好' && has('了起', n), // 好用|用了·好用|用起来. 最好用用脑子는 겹친 동사
     '评': (p, n) => n !== '理', '笑': (p, n) => has('生先居', n), '跑': (p, n) => n === '卡', '查': (p) => p === '企', '摇': (p, n) => n === '欲', '洗': (p) => p === '免'
  };
  function _redupVerb(tokens, text) {
    const s = Array.from(text).map((c) => _t2s.get(c) || c);
    let span = null;
    for (let k = 0; k + 1 < tokens.length; k++) {
      const a = tokens[k], b = tokens[k + 1];
      const i = a.i;
      const v = s[i];
      if (!a.han || !b.han || !a.p || b.i !== i + 1 || s[i + 1] !== v || !REDUP_VERBS.has(v)) continue;
      // 说说笑笑의 说说는 사전 단어라 경성으로 오지만 AABB라 본음
      if (/^word:/.test(b.src) && /5$/.test(b.p) && s[i + 2] === s[i + 3] && REDUP_PAIR.has((s[i + 2] || '') + (s[i + 3] || ''))) { b.p = a.p; b.src = 'rule:겹친동사'; continue; }
      if (a.p !== b.p) continue; // 사전 단어(看看·数数)가 이미 정한 자리는 두 읽기가 다르다
      if (s[i - 1] === v || s[i + 2] === v) continue;
      const after = (s[i + 2] || '') + (s[i + 3] || ''), before = (s[i - 2] || '') + (s[i - 1] || '');
      if (REDUP_PAIR.has(after) || REDUP_PAIR.has(before)) continue;
      if (v === '吃' && s[i + 2] === '地') continue; // 吃吃地笑는 의성어 chīchī
      if (REDUP_NOT[v] && REDUP_NOT[v](s[i - 1] || '', s[i + 2] || '')) continue;
      span = span || _wordSpans(s, s);
      const A = span[i], B = span[i + 1];
      if (A && A[0] < i) continue; // 小说|说明·科学|学科: 앞 단어에 걸친 겹침
      if (A && A[1] > i + 2 && !(A[1] === i + 3 && (s[i + 2] === '看' || REDUP_VO.has(v + s[i + 2])))) continue; // 摇摇欲坠 같은 굳은 말. 试试看·想想看은 겹친 동사
      if (B && B[0] === i + 1 && B[1] > i + 2 && !REDUP_VO.has(s.slice(i + 1, B[1]).join(''))) continue;
      b.p = b.p.slice(0, -1) + '5';
      b.g = false;
      b.src = 'rule:겹친동사';
    }
  }

  // 뒤 글자 읽기가 바뀐 뒤(내 수정) 不·一의 변조만 다시 맞춘다. _sandhi가 이미 바꾼 값(bu2·yi2·yi4)도 받는다 —
  // 추측 읽기 기준으로 정해진 bú가 수정 뒤에도 남지 않게. 변조 꼴이 아닌 읽기(경성 등)는 그대로 둔다.
  function sandhiSyl(ch, syl, prevCh, nextCh, nextSyl, pprevCh) {
    const tone = nextSyl.charAt(nextSyl.length - 1);
    if (ch === '不' && /^bu[24]$/.test(syl)) return tone === '4' ? 'bu2' : 'bu4';
    if (ch === '一' && /^yi[124]$/.test(syl)) {
      if (isYiEnum(prevCh, nextCh) || keepYiPrev(prevCh, nextCh) || has(YI_KEEP_NEXT, nextCh) || isYiDay(prevCh, nextCh, pprevCh) || isYiScore(prevCh, pprevCh) || isYiYi(prevCh, nextCh, pprevCh)) return syl;
      return tone === '4' || tone === '5' ? 'yi2' : 'yi4';
    }
    return syl;
  }

  const MARKS = { a: 'āáǎà', e: 'ēéěè', i: 'īíǐì', o: 'ōóǒò', u: 'ūúǔù', 'ü': 'ǖǘǚǜ' };
  function toMark(syl) {
    const m = /^([a-zü]+)([1-5])$/.exec(syl);
    if (!m || m[2] === '5') return m ? m[1] : syl;
    const w = m[1];
    let k = w.indexOf('a');
    if (k < 0) k = w.indexOf('e');
    if (k < 0 && w.indexOf('ou') >= 0) k = w.indexOf('o');
    if (k < 0) for (let x = w.length - 1; x >= 0; x--) if ('iouü'.indexOf(w.charAt(x)) >= 0) { k = x; break; }
    if (k < 0) return (w + ['̄', '́', '̌', '̀'][Number(m[2]) - 1]).normalize('NFC'); // 嗯 n2·呣 m2처럼 모음 없는 음절은 n·m 위에 성조 부호
    return w.slice(0, k) + MARKS[w.charAt(k)].charAt(Number(m[2]) - 1) + w.slice(k + 1);
  }
  function _format(syl, style) {
    if (style === 'num') return syl.replace('ü', 'v');
    if (style === 'none') return syl.replace(/[1-5]$/, '');
    return toMark(syl);
  }

  // 사용자 수정 { 문장: { 글자위치: 숫자 성조 병음 } }. 위치는 Array.from(문장) 기준(이모지 같은 두 칸짜리 글자도 한 칸).
  let _fixes = {};
  const SYL_RE = /^[a-zü]+[1-5]$/;
  function setFixes(f) { _fixes = f && typeof f === 'object' ? f : {}; _learned = null; }

  // 내 수정에서 배운 묶음 { 묶음 키: 숫자 성조 병음 }. 저장하지 않고 내 수정이 바뀔 때마다 다시 만든다 —
  // 되돌리면 배운 것도 같이 사라지게. 한 묶음이 서로 다른 읽기로 나오면 믿을 수 없어 뺀다(null).
  // 앞+글자·글자+뒤 두 글자 묶음은 쓰지 않는다: 弹钢琴의 tán이 弹道·弹片으로, 降价의 jiàng이 宁死不降으로 번져
  // 뉴스·위키 문장에서 두 글자 묶음으로만 옮긴 자리의 절반가량이 틀렸다(밑줄도 사라져 확인 목록에서 빠진다).
  let _learned = null; // 번체→간체 표가 읽힌 뒤 처음 읽을 때 만든다
  // 내 수정 문장의 분할은 글자와 단어 목록으로만 정해져 한 번 계산하면 그대로다 — 읽기를 하나 고칠 때마다 수천 문장을 다시 나누지 않게 기억한다
  const _learnSpans = new Map();
  function _learn() {
    const m = new Map();
    const put = (key, syl) => { if (!m.has(key)) m.set(key, syl); else if (m.get(key) !== syl) m.set(key, null); };
    Object.keys(_fixes).forEach((text) => {
      const s = Array.from(text).map((c) => _t2s.get(c) || c);
      let span = _learnSpans.get(text);
      if (!span) { span = _wordSpans(s, s); _learnSpans.set(text, span); }
      Object.keys(_fixes[text]).forEach((k) => {
        const syl = _fixes[text][k];
        const key = SYL_RE.test(syl) ? _learnKey(s, span, Number(k)) : null;
        if (key) put(key, syl);
      });
    });
    _learned = m;
  }
  // 묶음 키 = 앞+글자+뒤 세 글자 + 띄어쓰기 분할의 (앞 단어 | 그 글자가 든 단어@단어 안 위치 | 뒤 단어).
  // 세 글자만 같으면 参加了|当地의 dāng이 直接了当|地로, 他以为|什么의 wéi가 所以|为什么로 옮겨 갔다 — 단어 경계까지 같을 때만 옮긴다.
  // 단어 목록이 없으면 분할이 비어 세 글자 묶음으로 돌아간다.
  function _learnKey(s, span, i) {
    if (!isHan(s[i]) || !isHan(s[i - 1] || '') || !isHan(s[i + 1] || '')) return null;
    const w = (sp) => (sp ? s.slice(sp[0], sp[1]).join('') : '');
    const own = span[i];
    return s[i - 1] + s[i] + s[i + 1] + '|' + (own ? w(span[own[0] - 1]) + '|' + w(own) + '@' + (i - own[0]) + '|' + w(span[own[1]]) : '');
  }

  // 확인할 자리인가. which: 'guess'(밑줄만, 기본) | 'learned'(다른 문장에서 배워 옮겨 적용한 자리만) | 'both'.
  // 고쳤거나 예외 표가 잡은 자리는 둘 다 아니라 셈에서 빠진다. 병음 모음 목록이 쓴다.
  function _isSlot(t, which) {
    if (t.u) return false;
    return which === 'learned' ? !!t.l : which === 'both' ? !!(t.g || t.l) : !!t.g;
  }
  function hasGuess(text, which) { return readings(text).some((t) => _isSlot(t, which)); }

  // 확인할 자리 목록 [{i:글자 위치, ch:글자, now:지금 읽기(숫자 성조)}]. 검수용 내보내기가 쓴다.
  function guessSlots(text, which) {
    return readings(text).filter((t) => _isSlot(t, which)).map((t) => ({ i: t.i, ch: t.t, now: t.p }));
  }

  // 글자·단어 표에 나오는 음절(성조 뺀 꼴)이어야 한다 — 'xx'처럼 병음이 아닌 글자가 경성으로 통과하지 않게. 데이터가 없으면 모양만 본다.
  let _bases = null;
  function _knownSyllable(syl) {
    if (!syl || !SYL_RE.test(syl)) return false;
    if (!_load()) return true;
    if (!_bases) {
      _bases = new Set(['r']);
      _chars.forEach((v) => _bases.add(v.replace(/[1-5]$/, '')));
      _words.forEach((v) => v.split(' ').forEach((x) => _bases.add(x.replace(/[1-5]$/, ''))));
    }
    return _bases.has(syl.replace(/[1-5]$/, ''));
  }

  // 밖(AI 검수 답)에서 가져온 수정 → 저장 형식. 받는 모양: { 문장: { 위치: 값 } } 또는 [{ text, fixes: { 위치: 값 } }].
  // 값은 병음, 또는 "글자:병음"(得:dei3). 글자가 붙으면 그 위치의 글자와 같을 때만 받는다 — AI가 위치를 한 칸 밀어 써도 엉뚱한 한자에 안 들어가게.
  // 병음은 숫자 성조(dei3)도 성조 부호(děi)도 받되, 둘 다 없는 값은 경성으로 오해하지 않게 건너뛴다(경성은 5).
  // opts.known(문장 → boolean)이 false인 문장은 저장하지 않고 unknown으로 센다(AI가 문장부호를 바꿔 돌려준 경우).
  // 단 앱이 내려받은 "내 수정 저장" 파일({type:'pinyin_my_fixes', fixes})은 known을 무시한다 — 다른 리스트·다른 기기의 수정을 남기려고 만든 파일이다.
  // 한자가 아닌 위치·키/병음 모양이 틀린 항목은 건너뛰고 센다.
  function parseFixes(data, opts) {
    let known = opts && typeof opts.known === 'function' ? opts.known : null;
    if (data && !Array.isArray(data) && data.type === 'pinyin_my_fixes' && data.fixes && typeof data.fixes === 'object' && !Array.isArray(data.fixes)) {
      data = data.fixes;
      known = null;
    }
    const out = {};
    let ok = 0;
    let skipped = 0;
    let unknown = 0;
    let rows = [];
    // AI가 내보낸 파일 구조({sentences:[{text,fixes}]})를 그대로 감싸 돌려줘도 받는다. fixes 없는 항목(guess만 있는 것)은 건너뛴다.
    if (data && !Array.isArray(data) && Array.isArray(data.sentences)) data = data.sentences;
    if (Array.isArray(data)) rows = data.map((r) => [r && r.text, r && r.fixes]);
    else if (data && typeof data === 'object') rows = Object.keys(data).filter((k) => k !== '_notes').map((k) => [k, data[k]]); // _notes는 문장 의심 메모(UI가 따로 받음)라 문장으로 세지 않는다
    rows.forEach(([text, fx]) => {
      if (typeof text !== 'string' || !fx || typeof fx !== 'object') { skipped++; return; }
      const keys = Object.keys(fx);
      if (known && !known(text)) { unknown += keys.length || 1; return; }
      const chars = Array.from(text);
      keys.forEach((k) => {
        const ks = String(k).trim();
        const idx = /^\d+$/.test(ks) ? Number(ks) : -1;
        let val = String(fx[k]).trim().normalize('NFC'); // 결합 부호로 온 성조도 한 글자로
        const vc = Array.from(val);
        let want = null;
        if (vc.length > 2 && (vc[1] === ':' || vc[1] === '：') && isHan(vc[0])) { want = vc[0]; val = vc.slice(2).join('').trim(); }
        const raw = val.toLowerCase().replace(/u:|v/g, 'ü'); // AI가 ü를 v나 u:로 써도 받는다
        const hasMark = Array.from(raw).some((c) => FROM_MARK[c]);
        const syl = SYL_RE.test(raw) ? raw : (hasMark ? fromMark(raw) : null);
        if (idx < 0 || idx >= chars.length || !isHan(chars[idx]) || (want && chars[idx] !== want) || !_knownSyllable(syl)) { skipped++; return; }
        (out[text] = out[text] || {})[idx] = syl;
        ok++;
      });
    });
    return { fixes: out, ok, skipped, unknown };
  }

  // AI 답의 "_notes" 중 고친 문장(suggest)이 있는 것만 문장 교체 후보로 뽑는다: [{ n, text, newText, why, fixes }].
  // n은 내보낼 때 붙인 리스트 번호(없으면 null). 고친 문장이 원문과 같거나 비었으면 교체가 아니라 메모일 뿐이라 뺀다.
  // fixes는 고친 문장 기준 글자 위치 → 읽기이고, 모양 검사는 교체를 받은 뒤 parseFixes가 한다.
  function parseEdits(data) {
    const notes = data && !Array.isArray(data) && Array.isArray(data._notes) ? data._notes : [];
    const out = [];
    notes.forEach((x) => {
      if (!x || typeof x.text !== 'string' || typeof x.suggest !== 'string') return;
      const text = x.text.trim();
      const newText = x.suggest.trim();
      if (!text || !newText || newText === text) return;
      const n = Number.isInteger(Number(x.n)) && x.n !== '' && x.n !== null ? Number(x.n) : null;
      out.push({ n, text, newText, why: String(x.why || ''), fixes: x.fixes && typeof x.fixes === 'object' && !Array.isArray(x.fixes) ? x.fixes : null });
    });
    return out;
  }

  // 파일 글에서 JSON만 뽑는다 — 코드블록 울타리·앞뒤 설명이 붙어 있어도 글 전체 → 먼저 나오는 괄호({ 또는 [)의 첫~마지막 짝 → 나머지 괄호 짝 순으로 읽어 보고, 모두 못 읽으면 던진다.
  function parseFixesText(str) {
    const s = String(str).replace(/^\uFEFF/, '');
    // 먼저 나오는 괄호부터 — 배열 답의 안쪽 { } 만 집어 읽지 않게.
    const pairs = [['{', '}'], ['[', ']']].sort((p, q) => (s.indexOf(p[0]) + 1 || 1e12) - (s.indexOf(q[0]) + 1 || 1e12));
    const cands = [s];
    pairs.forEach(([a, b]) => {
      const i = s.indexOf(a);
      const j = s.lastIndexOf(b);
      if (i >= 0 && j > i) cands.push(s.slice(i, j + 1));
    });
    for (const c of cands) {
      try { return JSON.parse(c); } catch { /* 설명이 섞인 글이면 다음 후보(잘라 읽기)로 */ }
    }
    throw new Error('no json');
  }

  // 성조 부호 병음(yī, lǜ) → 숫자 성조(yi1, lü4). 한자 데이터의 후보 읽기를 저장 형식으로 바꿀 때 쓴다. 못 바꾸면 null.
  const FROM_MARK = {};
  Object.keys(MARKS).forEach((v) => Array.from(MARKS[v]).forEach((c, k) => { FROM_MARK[c] = [v, k + 1]; }));
  Object.assign(FROM_MARK, { 'ń': ['n', 2], 'ň': ['n', 3], 'ǹ': ['n', 4], 'ḿ': ['m', 2] });
  function fromMark(syl) {
    let tone = 5;
    let out = '';
    for (const c of Array.from(String(syl || '').toLowerCase())) {
      if (FROM_MARK[c]) { out += FROM_MARK[c][0]; tone = FROM_MARK[c][1]; } else out += c;
    }
    out = out.replace('v', 'ü');
    return /^[a-zü]+$/.test(out) ? out + tone : null;
  }

  // 한자 글자마다 병음을 단 토큰 배열. 예외 표에 있는 문장은 그 읽기(한자 순서대로 숫자 성조 병음, 공백 구분)로 덮고,
  // 그 위에 사용자 수정을 덮고, 남은 밑줄 자리에는 내 수정에서 배운 읽기를 옮겨 얹는다. 토큰의 i는 글자 위치, u는 사용자가 고친 읽기, l은 옮겨 적용한 읽기.
  // 很地道·真地道(정통이다·진짜배기)의 道는 경성. 地道战·很多地道(땅굴)은 앞뒤가 달라 dào 그대로
  function _neutralDidao(tokens) {
    const at = (k) => (tokens[k] && tokens[k].han ? _t2s.get(tokens[k].t) || tokens[k].t : '');
    tokens.forEach((t, k) => {
      if (at(k) !== '道' || t.src !== 'word:地道' || has('战桥里内中口壕', at(k + 1) || '　')) return;
      if (has('很真', at(k - 2) || '　') || (at(k - 3) === '相' && at(k - 2) === '当')) t.p = 'dao5';
    });
  }

  // readings의 층 하나씩. 호출 순서는 readings 안에 그대로 있고(우선순위), 층끼리 서로의 상태를 읽지 않는다.
  function _applyException(tokens, text) {
    const ex = P.exceptionsZh && P.exceptionsZh[text];
    if (!ex) return;
    const parts = ex.split(' ');
    const han = tokens.filter((t) => t.han && t.p);
    if (parts.length === han.length) han.forEach((t, k) => { t.p = parts[k]; t.g = false; t.src = 'exception'; }); // 사람이 확인한 읽기라 추측이 아니다
  }

  function _applyFixes(tokens, text) {
    const fx = Object.prototype.hasOwnProperty.call(_fixes, text) ? _fixes[text] : null;
    if (!fx) return;
    tokens.forEach((t) => { if (t.han && t.p && typeof fx[t.i] === 'string' && SYL_RE.test(fx[t.i])) { t.p = fx[t.i]; t.g = false; t.u = true; t.src = 'fix'; } });
  }

  // 밑줄 자리에만, 다른 문장에서 검수한 읽기를 옮겨 적용한다(l). 사전·예외 표·내 수정이 정한 자리는 건드리지 않는다.
  function _applyLearned(tokens, text) {
    if (!_learned) _learn();
    if (!_learned.size || !tokens.some((t) => t.han && t.p && t.g && !t.u)) return;
    const s = Array.from(text).map((c) => _t2s.get(c) || c);
    const span = _wordSpans(s, s);
    tokens.forEach((t) => {
      if (!t.han || !t.p || !t.g || t.u) return;
      const key = _learnKey(s, span, t.i);
      const syl = key && _learned.get(key);
      if (syl) { t.p = syl; t.g = false; t.l = true; t.src = 'learned'; }
    });
  }

  // 바뀐 읽기(내 수정·옮겨 적용) 앞의 不·一 변조를 다시 맞춘다. 추측 읽기 기준으로 정해진 bú가 남지 않게.
  function _resandhiAfterChange(tokens) {
    tokens.forEach((t, k) => {
      const c = tokens[k - 1];
      if (!(t.u || t.l) || !c || !c.han || !c.p || c.u || c.wf) return; // 单一·一对一처럼 단어 끝 一(wf)는 뒤 글자를 고쳐도 yī 그대로
      c.p = sandhiSyl(c.t, c.p, k > 1 ? tokens[k - 2].t : '', t.t, t.p, k > 2 ? tokens[k - 3].t : '');
    });
  }

  function readings(text) {
    if (!_load()) return [];
    const tokens = _tokenize(text);
    _sandhi(tokens);
    let pos = 0;
    tokens.forEach((t) => { t.i = pos; pos += Array.from(t.t).length; });
    _applyException(tokens, text);
    _neutralDidao(tokens);
    _redupVerb(tokens, text); // 예외 표(pypinyin 기준 본음)보다 뒤, 사용자의 내 수정보다 앞
    _applyFixes(tokens, text);
    _applyLearned(tokens, text);
    _resandhiAfterChange(tokens);
    return tokens;
  }

  // 띄어쓰기 전용 단어 목록(pinyin_words_zh.js, 병음 없음). 없으면 단어 단위 표시는 글자 단위로 되돌아간다.
  // 항목 = 간체 단어 + 36진 비용 두 글자(jieba 빈도의 -ln을 0.1 단위로 낸 값, 클수록 드문 말).
  let _wordCost = null;
  let _wordPos = null;
  let _wordMax = 1;
  let _wordGlue = null;
  let _showCost = null; // 표시 전용 단어(wordsZhShow). 읽기 쪽 _wordCost.has 판정이 흔들리지 않게 따로 둔다
  let _showMax = 1;
  const UNKNOWN_COST = 200;
  function _loadWordSet() {
    if (_wordCost) return true;
    if (typeof P.wordsZh !== 'string' || !P.wordsZh) return false;
    _wordCost = new Map();
    // 품사(wordsZhPos)는 wordsZh와 같은 순서라 구(句) 항목을 지우기 전에 짝짓는다. 없거나 길이가 다르면 비워 둬 품사 조건이 걸리지 않는다
    const entries = P.wordsZh.split('|');
    const posOk = typeof P.wordsZhPos === 'string' && P.wordsZhPos.length === entries.length;
    _wordPos = new Map();
    entries.forEach((e, k) => {
      if (e.length < 3) return;
      const w = e.slice(0, -2);
      if (posOk) _wordPos.set(w, P.wordsZhPos[k]);
      _wordCost.set(w, parseInt(e.slice(-2), 36));
      if (w.length > _wordMax) _wordMax = w.length;
    });
    // 为了·除了·沿着처럼 조사 글자가 들어 있어도 한 단어인 말 — 아래에서 떼지 않는다.
    _wordGlue = new Set(typeof P.wordsZhGlue === 'string' ? P.wordsZhGlue.split('|') : []);
    // jieba 사전에는 保护环境·慢慢说·第一次처럼 목록의 두 단어가 이어진 구(句)도 들어 있어 통째로 붙어 버린다 —
    // 네 글자 이상이 목록의 두 단어(각 2자 이상)로 쪼개지거나, 第~·AA+한 글자(慢慢说)이면 떼어 낸다. 굳은 말(glue)은 남긴다.
    const phrases = [];
    _wordCost.forEach((c, w) => {
      if (_wordGlue.has(w)) return;
      if (w.length === 3 && (w.charAt(0) === '第' || (w.charAt(0) === w.charAt(1) && w.charAt(2) !== w.charAt(0)))) { phrases.push(w); return; }
      for (let k = 2; k <= w.length - 2; k++) {
        if (_wordCost.has(w.slice(0, k)) && _wordCost.has(w.slice(k))) { phrases.push(w); return; }
      }
    });
    phrases.forEach((w) => _wordCost.delete(w));
    _showCost = new Map();
    _showMax = _wordMax;
    String(P.wordsZhShow || '').split('|').forEach((e) => {
      if (e.length < 3) return;
      const w = e.slice(0, -2);
      _showCost.set(w, parseInt(e.slice(-2), 36));
      if (w.length > _showMax) _showMax = w.length;
    });
    return true;
  }

  // 병음 줄에 보이는 중국어 문장부호는 서양식으로 바꾼다(읽기 계산과 무관, 표시만).
  const WEST_PUNCT = { '。': '.', '，': ',', '、': ',', '？': '?', '！': '!', '：': ':', '；': ';', '（': '(', '）': ')', '“': '"', '”': '"', '‘': "'", '’': "'", '《': '«', '》': '»', '〈': '‹', '〉': '›', '「': '"', '」': '"', '『': '"', '』': '"', '…': '...', '……': '...' };
  // 부호·닫는 따옴표 뒤 여는 따옴표는 한 칸 띄운다(shuō: "nǐhǎo). 여는 괄호는 붙여 둔다.
  function _westPunct(s) { return s.replace(/([。，、？！：；”’」』])(?=[“‘「『])/g, '$1 ').replace(/……|[。，、？！：；（）“”‘’《》〈〉「」『』…]/g, (c) => WEST_PUNCT[c]); }
  // ── 아라비아 숫자 읽기(표시용) ──
  // 읽는 법이 분명한 꼴(연도·날짜·시각·퍼센트·서수·뒤에 단위나 양사, 앞뒤 말로 가려지는 8:30·1/2·-5·3-5天)만 병음으로 바꾸고, 나머지(번호·모델명·날짜·점수)는 숫자 그대로 둔다 —
  // 틀린 읽기를 가르치는 것보다 낫다. 한자 토큰의 읽기·글자 위치는 건드리지 않아 고친 읽기·밑줄과 무관하다.
  const NUM_SYL = { '零': 'ling2', '一': 'yi1', '二': 'er4', '两': 'liang3', '三': 'san1', '四': 'si4', '五': 'wu3', '六': 'liu4', '七': 'qi1', '八': 'ba1', '九': 'jiu3',
    '十': 'shi2', '百': 'bai3', '千': 'qian1', '万': 'wan4', '亿': 'yi4', '点': 'dian3', '分': 'fen1', '之': 'zhi1', '下': 'xia4', '负': 'fu4', '正': 'zheng4', '摄': 'she4', '氏': 'shi4', '度': 'du4' };
  const HZ = '零一二三四五六七八九';
  const NUM_UNIT_RE = /^(?:雷亚尔|新元(?![素年])|美元|日元|港元|欧元|歐元|韩元|韓元|公里|公斤|公分|公尺|公顷|公頃|公升|平方|立方|小时|小時|分钟|分鐘|英里|英寸|英尺|厘米|毫米|毫升|世纪|世紀|星期|方呎|方尺|英亩|英畝|英镑|英鎊|加元|美仙|[处處](?![理于於])|[国國](?![道际際内內庆慶家旗])|核(?![显顯酸查验驗])|州(?!法)|[胜勝](?!利)|[负負](?![责責])|[节節](?!能)|集(?!中)|票(?!房)|[呎吋亩畝哩磅碼码席盒包片桿杆级級步县縣瓶杯桶页頁个個位名人元块塊只隻成期省本件条條张張台臺辆輛家次天周週岁歲米克斤吨噸度倍项項场場座所部篇种種届屆套门門层層楼樓户戶批起例口头頭匹份支枚颗顆棵封首幅间間架艘笔筆款类類组組对對双雙剂劑万萬亿億千百多余餘宗])/;

  // 숫자 뒤 영문은 모델명(5G·3D)일 수 있어 뜻이 하나인 단위만 받는다.
  const NUM_METRIC_RE = /^(?:km|kg|cm|mm|mg|ml|mL)(?![A-Za-z0-9])/;

  // 홀로 1이 yí로 바뀌는 4성·경성 양사. NUM_UNIT_RE에 4성 양사를 더하면 여기도 더한다(시험의 양사 목록에도).
  const YI2_UNIT = '个個次位项項件块塊片万萬亿億辆輛岁歲套部届屆座户戶例类類对對剂劑份架道倍度℃°摄攝字段粒句串副袋顿頓克步页頁处處县縣票磅胜勝负負立吋日遍趟会會列';
  // 2024元旦·2024成都: 연도 뒤 낱말의 첫 글자가 양사와 같은 꼴. 2000人工作·2000元은 수량이라 00으로 끝나는 수에는 쓰지 않는다.
  const YEAR_NOUN_RE = /^(?:[款国國省]|元[旦宵月]|天[津猫气]|成[都人]|[台臺][北湾灣州]|首[届屆都次场場发發个個批轮輪]|人[工才民]|本[科届屆土田]|家[电電博]|周[杰口]|名[单單]|[点點][评評])/;
  // 1500年的历史·1000年前은 기간. 끝이 00인 수에만 쓴다. 2000年历史最高는 연도다.
  const YEAR_SPAN_RE = /^年(?:来|來|间|間|内|內|多|左右|之久|以上|的时间|的時間|的?[历歷]史(?![最性新上同学學])|的?(?:风雨|風雨|沧桑|滄桑))/;
  // 拥有2022年世界杯转播权·通过了2019年预算: 앞말만으로 기간이라 볼 수 없는 연도. 끝이 00이 아닌 1900~2099는 距今·长达 뒤에서만 기간이다.
  const YEAR_SPAN_SURE = /(?:距今[约約]?|[长長][达達])$/;
  // 단어 첫 글자이기도 한 양사는 그 단어를 뺀다(根据·角色·轮船). 路·排는 2를 èr로, 세 자리는 한 자리씩 읽는 일이 많아 넣지 않는다.
  const NUM_UNIT2_RE = /^(?:[摄攝]氏度|℃|°C|美[金分]|字(?![母体體样樣迹跡符典条條面幕源形数數])|段(?!落)|粒(?!子)|[轮輪](?![流船廓胎换換子椅滑])|句(?![子号號法型])|串(?![联聯通])|副(?![词詞主总總教部市省业業作产產])|袋(?![子鼠])|[顿頓](?![时時])|根(?![据據本源基系部])|毛(?![病巾发髮毯衣线線利])|角(?![度色落逐球马馬形])|道(?![路德理教具士歉家谢謝别賀贺])|尺(?![寸度子码碼])|碗|朵|趟|会儿|會兒|遍(?![布地及体體])|盘(?![点點活古旋踞])|把(?![球他她它这這那其自我你])|列(?![为為入出举舉表强強席明]|第[一二三四五六七八九十]+(?:名|位|(?![一-鿿])))|升(?![级級高温溫值职職学學旗空入至到为為了幅降腾騰华華\d])|回(?=$|[合，。！？,.!?])|折(?=$|[，。！？,.!?优優扣起销銷券]))/;
  // 打8折. 52折 같은 두 자리는 한 자리씩 읽어 숫자로 둔다.
  const _isDiscount = (n, b, a) => n < 10 && /^折(?![叠疊返射腾騰])/.test(a) && (/打了?$/.test(b) || NUM_UNIT2_RE.test(a));
  // 1点儿水·降了1级: 뒤가 点·级여도 시각·등급이 아니라 적은 양·오르내린 폭이라 一가 변조되고 2는 两이다.
  const _isAmount = (b, a) => (/^(?:点儿|點兒)/.test(a) && !/(?:[午晨晚早天点點]|晚上|早上)$/.test(b))
    || (/(?:有|差|给我|給我)$/.test(b) && /^[点點](?![钟鐘半左前后後到至开開分的才就场場班和、吗嗎那\d零一二三四五六七八九十]|出发|出發|起飞|起飛)/.test(a))
    || (/(?:降|升|提高|提升|下调|下調|上调|上調|跳|高|低)(?:了|过|過)?$/.test(b) && /^[级級](?=$|[，。；！？,.;!?、）)]|工资|工資)/.test(a));
  const YEAR_SPAN_PREV = /(?:距今[约約]?|[长長][达達]|[历歷][时時经經]|倒退|[拥擁]有|已有|(?:^|[^通度错錯熬])[过過]了|活了)$/;

  // 0 ≤ n < 1조를 한자 수사 덩어리 목록으로(덩어리는 붙여 쓰는 단위: 二十五 · 三百 · 万).
  function _cardinal(n) {
    if (n === 0) return ['零'];
    const out = [];
    let gap = false;
    [[1e8, '亿'], [1e4, '万'], [1, '']].forEach(([base, mark]) => {
      const g = Math.floor(n / base) % 10000;
      if (!g) { if (out.length) gap = true; return; }
      if (out.length && (gap || g < 1000)) out.push('零');
      gap = false;
      let zero = false, started = false;
      [[1000, '千'], [100, '百'], [10, '十']].forEach(([v, u]) => {
        const d = Math.floor(g / v) % 10;
        if (!d) { if (started) zero = true; return; }
        if (zero) out.push('零');
        zero = false;
        const lead = v === 10 && d === 1 && !started && !out.length;   // 十五(一十五 아님)
        out.push((lead ? '' : d === 2 && v === 1000 ? '两' : HZ[d]) + u);
        started = true;
      });
      const d = g % 10;
      if (d) {
        if (zero) out.push('零');
        if (out.length && /十$/.test(out[out.length - 1])) out[out.length - 1] += HZ[d];
        else out.push(g === 2 && mark ? '两' : HZ[d]);
      }
      if (mark) out.push(mark);
    });
    return out;
  }

  const CLOCK_PREV = /[点點时時]\s*(?:\d+\s*分\s*)?$/;

  // 8:30은 점수·비율, 1/2는 날짜, -는 전화번호·모델명일 수 있어 앞뒤 말이 뜻을 정해 줄 때만 읽는다.
  const CLOCK_WORD = '(?:上午|下午|早上|早晨|清晨|晚上|中午|凌晨|傍晚|夜里|夜裡)';
  const CLOCK_HEAD = new RegExp(CLOCK_WORD + '\\s*(?:\\d{1,2}[:：]\\d\\d\\s*(?:[-–—－~～,，、]|至|到|和)\\s*)*$');
  const CLOCK_TAIL = /^(?:\s*(?:[-–—－~～]|至|到)\s*\d{1,2}[:：]\d\d)?\s*(?:起床|出发|出發|开始|開始|开会|開會|开门|開門|关门|關門|上班|下班|上课|上課|下课|下課|集合|睡觉|睡覺)/;
  const FRACTION_HEAD = /(?:超过|超過|不到|大约|大約|约|約|近|喝了|吃了|用了|剩下|剩|有|增加了?|减少了?|減少了?|下降了?|上升了?)$/;
  const FRACTION_TAIL = /^(?:的|杯|瓶|碗|勺|汤匙|茶匙|左右|以上|以下)/;
  const RANGE_UNIT = /^(?:℃|°C|摄氏度|攝氏度|[%％‰天人岁歲个個元米月周週倍次万萬亿億吨噸度年]|美元|公里|千米|厘米|公斤|小时|小時|分钟|分鐘)/;

  // 전화·번호를 부르는 자리의 -는 빼기도 범위도 아니다.
  const DIAL_HEAD = /(?:拨打|撥打|电话|電話|号码|號碼|编号|編號|热线|熱線)\s*[是为為：:]?\s*[-−+＋]?$/;

  // 기호로 이은 두 수(시각·분수·범위)를 병음으로. 바꾸지 않을 꼴이면 null. used는 뒤에서 함께 읽어 치운 글자 수.
  function _compoundNumber(x, y, mark, before, after, style, unit) {
    const b = before.replace(/\s+$/, ''), a = after.replace(/^\s+/, '');
    // 上午8:30-10:00의 뒤 시각은 앞이 -여도 시각이다
    const later = (mark === ':' || mark === '：') && /\d[:：]\d\d\s*(?:[-–—－~～,，、]|至|到|和)$/.test(b) && (CLOCK_HEAD.test(b) || CLOCK_TAIL.test(a));
    if ((!later && /[A-Za-z\d.,/:：#$¥￥−+＋-]$/.test(b)) || /^(?:[A-Za-z]|[-–—~～:：/.]\s*\d)/.test(a) && !CLOCK_TAIL.test(a) && !((mark === ':' || mark === '：') && CLOCK_HEAD.test(b) && /^(?:[-–—~～]|至|到)\s*\d{1,2}[:：]\d\d/.test(a))) return null;
    if (DIAL_HEAD.test(b)) return null;
    const say = (words) => _numberPinyin(words, '', '', style, unit);
    if (mark === ':' || mark === '：') {
      const h = Number(x), m = Number(y);
      if (x.length > 2 || y.length !== 2 || h > 24 || m > 59 || !(CLOCK_HEAD.test(b) || CLOCK_TAIL.test(a))) return null;
      const words = (h === 2 ? ['两'] : _cardinal(h)).concat('点');
      if (m) words.push(...(m < 10 ? ['零'] : []), ..._cardinal(m), '分');
      return { py: say(words), used: 0 };
    }
    if (mark === '/') {
      if (!/^\d{1,3}$/.test(x) || !/^\d{1,3}$/.test(y) || !(Number(x) > 0 && Number(x) < Number(y))) return null;
      if (!(/占(?:总数|總數|全部|总量|總量)?的?$/.test(b) || (FRACTION_HEAD.test(b) && FRACTION_TAIL.test(a)))) return null;
      return { py: say(_cardinal(Number(y)).concat('分', '之', _cardinal(Number(x)))), used: 0 };
    }
    const u = RANGE_UNIT.exec(a);
    const lo = Number(x.replace(/,/g, '')), hi = Number(y.replace(/,/g, ''));
    if (!u || !(lo < hi) || /^0\d/.test(x)) return null;
    if ((u[0] === '年' && hi >= 100) || (u[0] === '月' && hi > 12)) return null;   // 2019-2020年은 연도라 dào로 잇지 않는다
    // 第·年 같은 앞말로 二/两을 가르므로(第2-3次 èr, 2-3月 èr, 2-3年 liǎng) 앞말을 함께 넘긴다
    const second = _numberWords(y, b, a);
    if (!second) return null;
    const per = /^[%％‰]/.test(a);
    const deg = /^(?:℃|°C)/.exec(a);
    let py = per ? _format('bai3', style) : '';
    const join = unit === 'word' ? '' : ' ';
    py = per ? [a[0] === '‰' ? 'qian1' : 'bai3', 'fen1', 'zhi1'].map((v) => _format(v, style)).join(join) + ' ' : '';
    const first = per ? null : _numberWords(x, b, a) || (lo === 2 ? ['两'] : _cardinal(lo));
    py += say(per ? _numberWords(x, '百分之', '') || _cardinal(lo) : first) + ' ' + _format('dao4', style) + ' '
      + _numberPinyin(per ? second.slice(1) : second, per ? '' : b, per ? '' : a, style, unit);
    if (deg) py += ' ' + ['she4', 'shi4', 'du4'].map((v) => _format(v, style)).join(join);
    return { py, used: per || deg ? after.length - a.length + u[0].length : 0 };
  }

  // 한 숫자의 읽기 덩어리. 바꾸지 않을 꼴이면 null. before·after는 숫자 앞뒤의 원문.
  function _numberWords(num, before, after) {
    const b = before.replace(/\s+$/, ''), a = after.replace(/^\s+/, '');
    const metric = NUM_METRIC_RE.test(a);
    // 20至30人·3、4天: 앞 수도 뒤 수의 단위로 읽는다(한쪽만 병음이 되지 않게). 1、3个처럼 번호일 수 있는 꼴은 이웃한 한 자리 수만 받는다.
    const range = /^([至到、])\s*((?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?)(?![\d:：.]|,\d)/.exec(a);
    if (range && (range[1] !== '、' || (b && /^\d$/.test(num) && Number(range[2]) === Number(num) + 1) || _isRisingList(num, b, a)) && !/第$/.test(b)) {
      const rest = a.slice(range[0].length).replace(_isRisingList(num, b, a) ? /^(?:、\d{1,2}(?!\d))+/ : /^(?:、\d(?!\d))+/, '');   // 4、5、6月
      const per = /^\s*([%％‰])/.exec(rest);
      if (!per) return _numberWords(num, before, rest);
      return range[1] === '、' ? null : _numberWords(num, before, per[1]);   // 5至10%는 百分之五至十
    }
    if ((/[A-Za-z]-?$/.test(b) && !/°C\s*-$/.test(b)) || (/^-?[A-Za-z]/.test(a) && !metric)) return null;   // iPhone 15 · 5G · H7N9
    if (/\d\s*[-–—~～:：/.,]$/.test(b) || /^[-–—~～:：/]\s*\d/.test(a) || /[/#$¥￥]$/.test(b)) return null;
    // 气温-5℃는 零下. 범위의 뒤 수(-10~-5℃)는 앞 수가 숫자로 남으므로 함께 둔다
    const below = /[-−]$/.test(b) && /^(?:℃|°C)/.test(a) && !/(?:\d|℃|°C)\s*[-−]$/.test(b) && !/\d\s*(?:[~～—–]|至|到)\s*[-−]$/.test(b);
    const sign = !below && /(?:为|為|是|海拔|率|值|结果|結果|正数|正數|负数|負數|同比|环比|環比|增长|增長)\s*[:：]?\s*([-−+＋])$/.exec(b);
    // 电话是+86처럼 +는 국가 번호일 수 있어 수를 말하는 자리에서만 正
    if (sign && !DIAL_HEAD.test(b) && !/^\s*(?:[-–—~～:：/⁄,，、]\s*)?\d/.test(a) && !(/[+＋]/.test(sign[1]) && !/(?:正数|正數|同比|环比|環比|增长率?[为為]?|增長率?[为為]?|结果[为為是]|結果[为為是]|值[为為是])\s*[+＋]$/.test(b))) {
      const rest = /^[%％‰]/.test(a) ? [a[0] === '‰' ? '千分之' : '百分之'] : [];
      const v = /^(\d+)(?:\.(\d+))?$/.exec(num);
      if (!v || v[1].length > 12 || (v[1].length > 1 && v[1][0] === '0') || (/^[A-Za-z]/.test(a) && !NUM_METRIC_RE.test(a))) return null;
      const said = v[2] === undefined ? _cardinal(Number(v[1])) : _cardinal(Number(v[1])).concat('点', Array.from(v[2], (c) => HZ[+c]));
      return Object.assign(rest.concat(said), { sign: /[+＋]/.test(sign[1]) ? '正' : '负' });
    }
    if (!below && /[-−]$/.test(b) && !/(?:\d\s*(?:[%％]|[年月日号號点點时時元个個米度])|℃|°C)\s*[-−]$/.test(b)) return null;   // 2022年-2025年의 -는 음수가 아니라 범위
    const m = /^(\d{1,3}(?:,\d{3})+|\d+)(?:\.(\d+))?$/.exec(num);
    if (!m) return null;
    const int = m[1].replace(/,/g, ''), dec = m[2];
    const dateZero = (/^日/.test(a) && /月$/.test(b)) || (/^月/.test(a) && /年$/.test(b));   // 5月01日
    if (int.length > 12 || (int.length > 1 && int[0] === '0' && !/^[分秒]/.test(a) && !dateZero)) return null;
    const digits = (str) => Array.from(str, (c) => HZ[+c]);
    const n = Number(int);
    const read = () => (dec === undefined ? _cardinal(n) : _cardinal(n).concat('点', digits(dec)));
    if (below) return Object.assign(['零下'].concat(read()), { minus: true });
    // 5至10%의 10: 百分之는 앞 수에 붙였다
    if (/^[%％‰]/.test(a)) {
      const per = a[0] === '‰' ? '千分之' : '百分之';
      const first = /((?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?)[至到]$/.exec(b);
      const head = first && b.slice(0, first.index);
      // 앞 수가 숫자로 남는 꼴이면 百分之와 %가 함께 사라지므로 여기서 다시 붙인다
      return first && !/[A-Za-z\d.-]$|\d,$/.test(head) && _numberWords(first[1], head, a[0]) ? Object.assign(read(), { percent: true }) : [per].concat(read());
    }
    if (/(?:[零一二两兩三四五六七八九十百千万萬亿億几幾]|\d\s*)分之(?:\d+(?:\.\d+)?[至到])?$/.test(b)) return read();   // 百分之74至85 · 四分之2
    if (/^[对對]\d/.test(a) || /\d[对對]$/.test(b)) return dec === undefined ? read() : null;   // 1对1
    if (/^比\d/.test(a) || /\d比$/.test(b)) return (/^(?:19|20)\d\d$/.test(int) && /^比(?:19|20)\d\d|^(?!比)/.test(a)) ? null : read();   // 3比1. 2024比2023은 연도다
    if (/第(?:\s*\d+\s*[、至到和])*$/.test(b)) return dec === undefined ? read() : null;   // 第1、2名
    if (/^年/.test(a)) {
      if (dec === undefined && /公元前?(?:\d{1,4}年?(?:至|到|[-—~～]))?$/.test(b) && /^\d{3,4}$/.test(int) && !/00$/.test(int)) return [digits(int).join('')];   // 公元前221年 · 公元618年至907年
      if (dec !== undefined) return read();
      const span = YEAR_SPAN_RE.test(a);
      // 2008年来北京은 연도, 2000年来는 기간 — 끝이 00일 때만 뒷말을 본다
      if (int.length === 4 && /00$/.test(int) && /^年前(?![后後])/.test(a) && !YEAR_SPAN_PREV.test(b)) return n >= 1900 && n <= 2000 ? null : read();   // 2000年前은 "2000년 이전"일 수도 있다
      if (int.length === 4 && /^(?:1\d|20|2100$)/.test(int) && !(span && /00$/.test(int)) && !(/00$/.test(int) || n < 1900 ? YEAR_SPAN_PREV : YEAR_SPAN_SURE).test(b)) return [digits(int).join('')];
      if (int.length === 2 && n >= 60 && !span && !/^年[代前后後]/.test(a)) return null;   // 98年은 연도(九八)인지 기간인지 모른다
      return n === 2 && !/^年[级級]/.test(a) ? ['两'] : read();
    }
    if (/^月/.test(a)) return n >= 1 && n <= 12 ? read() : n === 2 ? ['两'] : null;
    if (/^日(?!元)/.test(a)) {   // 60日内는 날짜일 수 없으니 기간, 2日游는 이틀
      if (n === 2 && dec === undefined && !/月$/.test(b) && /^日(?:内|內|游(?![客人行览覽]))/.test(a)) return ['两'];
      return n >= 1 ? read() : null;
    }
    if (/^[号號][线線楼樓]/.test(a)) return dec === undefined ? read() : null;   // 3号线·5号楼 — 그 밖의 号는 번호일 수 있다
    if (/^[号號]/.test(a)) return /(?:月|[今明昨]天|[前后後]天)$/.test(b) && n <= 31 ? read() : null;
    if (/^[级級届屆]/.test(a) && /^(19|20)\d\d$/.test(int)) return null;   // 2019级·2020届는 학번처럼 한 자리씩 읽는다
    if (/^(?:19|20)\d\d$/.test(int) && !/00$/.test(int) && dec === undefined && m[1] === int && YEAR_NOUN_RE.test(a)) return null;
    const clock = /^[点點时時分秒]/.test(a);
    if (/^折/.test(a)) { if (!_isDiscount(n, b, a)) return null; }
    else if (!clock && !metric && !NUM_UNIT_RE.test(a) && !NUM_UNIT2_RE.test(a)) return null;
    if (int[0] === '0' && int.length > 1) return ['零'].concat(read());
    if (n === 2 && dec === undefined) {
      if (_isRankHand(b, a)) return ['二'];
      if (/^[层層]/.test(a)) return null;                       // 二层(2층)인지 两层(두 겹)인지 모른다
      // 8点2分은 시각이라 二, 得2分·慢2秒·2分球는 两
      if (/^分之/.test(a) || (/^[分秒](?![钟鐘])/.test(a) && CLOCK_PREV.test(b))) return ['二'];
      return /^(?:[楼樓级級]|世[纪紀])/.test(a) && !_isAmount(b, a) ? ['二'] : ['两'];
    }
    return read();
  }

  // 20、30岁·4、7、10月: 커지는 수가 岁·月 앞에 늘어서면 모두 읽는다. 문장 첫머리·부호 뒤의 1、은 항목 번호일 수 있다.
  function _isRisingList(num, b, a) {
    const m = /^((?:、\d{1,2})+)(岁|歲|月)/.exec(a);
    if (!m || !/^\d{1,2}$/.test(num) || !b || /[。；;：:，,.？?！!]$/.test(b)) return false;
    const list = [num].concat(m[1].slice(1).split('、')).map(Number);
    return list.every((v, k) => (!k || v > list[k - 1]) && (m[2] !== '月' || (v >= 1 && v <= 12)));
  }

  // 수사 덩어리를 병음으로. unit='word'면 덩어리 안은 붙여 쓴다. 一의 성조 변화: 百·千·万·亿 앞, 그리고 홀로 1이 양사 앞일 때.
  function _numberPinyin(words, before, after, style, unit) {
    const single = words.length === 1 && words[0] === '一';
    const rest = after.replace(/^\s+/, '');
    const next = Array.from(rest)[0] || '';
    const amount = _isAmount(before.replace(/\s+$/, ''), rest) || /^折/.test(rest);
    const ordinal = !amount && (/第(?:\s*\d+\s*[、至到和])*\s*$/.test(before) || /^比\d/.test(rest) || /\d比\s*$/.test(before) || /^(?:年[级級]|世[纪紀]|日(?!元|内|內|游(?![客人行览覽]))|[月号號点點楼樓级級])/.test(rest) || /^[对對]\d/.test(rest) || /^分之/.test(rest)
      || (/^日/.test(rest) && /月\s*$/.test(before)) || (/^[分秒]/.test(rest) && CLOCK_PREV.test(before)));
    const out = words.map((w, k) => {
      const chars = Array.from(w);
      const joined = unit === 'word' && !/^[零一二三四五六七八九]{3,4}$/.test(w);   // 연도 서너 자리는 띄어 읽는다
      return chars.map((c, j) => {
        let syl = NUM_SYL[c];
        if (c === '一' && words.length + chars.length > 2) {
          const tail = j > 0 && chars[j - 1] === '十';   // 十一万의 一은 끝자리라 yī 그대로(한자 十一万과 같은 규칙)
          const nx = tail ? '' : chars[j + 1] || (words[k + 1] || '')[0];
          if (nx === '百' || nx === '千') syl = 'yi4';
          else if (nx === '万' || nx === '亿') syl = 'yi2';
        } else if (c === '一' && single && !ordinal && (amount || /^[年日分秒]/.test(next) || NUM_UNIT_RE.test(rest) || NUM_UNIT2_RE.test(rest))) {
          syl = has(YI2_UNIT, next) ? 'yi2' : 'yi4';
        }
        // 十二 shí’èr — a·o·e로 시작하는 음절 앞 경계(단어 읽기와 같은 표기)
        return (joined && j && /^[aoe]/.test(syl) ? '\uE000' : '') + _format(syl, style);
      }).join(joined ? '' : ' ');
    });
    return out.join(' ');
  }

  // 한자 아닌 덩어리(raw, chars의 at부터) 안의 숫자를 병음으로 바꾼다. chars는 화면에 보이는 글자다.
  function _readNumbers(raw, chars, at, style, unit) {
    const half = _halfWidth(raw).replace(/(\d)·(?=\d)/g, '$1.');   // 옛 신문의 1·4万은 1.4万
    if (!/\d/.test(half)) return raw;
    const head = _halfWidth(chars.slice(0, at).join('')), tail = _halfWidth(chars.slice(at + Array.from(raw).length).join(''));
    const syls = (word) => Array.from(word, (c) => _format(NUM_SYL[c], style)).join(unit === 'word' ? '' : ' ');
    let out = '', last = 0;
    half.replace(/(\d+(?:[.,]\d+)*)(?:\s*([:：/~～–—-])\s*(\d+(?:[.,]\d+)*))?/g, function each(num, x, mark, y, i) {
      if (i < last) return num;
      const before = head + half.slice(0, i), after = half.slice(i + num.length) + tail;
      if (mark) {
        const both = _compoundNumber(x, y, mark, before, after, style, unit);
        if (both) {
          const pre = raw.slice(last, i);
          last = i + num.length + both.used;
          out += pre + (/[A-Za-z0-9]$/.test(out + pre) ? ' ' : '') + both.py + (/^[A-Za-z0-9]/.test(half.slice(last)) ? ' ' : '');
          return num;
        }
        each(x, x, undefined, undefined, i);
        each(y, y, undefined, undefined, i + num.length - y.length);
        return num;
      }
      const words = _numberWords(num, before, after);
      if (!words) return num;
      let end = i + num.length;
      const prefix = /分之$|^零下$/.test(words[0]) ? words[0] : '';
      if (words.percent || /分之$/.test(prefix)) end += /^\s*[%‰]?/.exec(half.slice(end))[0].length;
      const py = prefix
        ? syls(prefix) + ' ' + _numberPinyin(words.slice(1), '', words.minus ? after : '', style, unit)
        : _numberPinyin(words, before, after, style, unit);
      const deg = /^\s*(?:℃|°C)/.exec(half.slice(end));
      if (deg) end += deg[0].length;
      let pre = raw.slice(last, i);
      if (words.minus || words.sign) pre = pre.replace(/[-−+＋]\s*$/, '');
      out += pre + (/[A-Za-z0-9]$/.test(out + pre) ? ' ' : '') + (words.sign ? syls(words.sign) + ' ' : '') + py + (deg ? ' ' + syls('摄氏度') : '');
      if (/^[A-Za-z0-9]/.test(half.slice(end))) out += ' ';
      last = end;
      return num;
    });
    return out + raw.slice(last);
  }

  // 음절 경계 ’는 _westPunct가 따옴표로 보고 '로 바꾸므로 자리표시자로 지나간 뒤 되돌린다.
  // 目前，300人처럼 부호와 숫자·영문이 한 덩어리로 묶인 자리도 한 칸 띄운다. 3：2·20、30岁처럼 앞도 숫자면 그대로 붙인다.
  function _otherText(raw, chars, at, style, unit) {
    return _westPunct(_readNumbers(raw, chars, at, style, unit).trim().replace(/(^|[^A-Za-z0-9\u00C0-\u024F])([，。、？！；：])(?=[A-Za-z0-9\u00C0-\u024F])/g, '$1$2 ')).replace(/\uE000/g, '’');
  }

  // 화면 공백용: o=여는 부호로 끝남(뒤 공백 없음), c=닫는·끝 부호로 시작(앞 공백 없음). 읽기 계산과 무관.
  const OPENERS = '“‘「『（(《〈【[';
  const CLOSERS = '。，、？！：；）”’」』》〉】]…)';
  function _punctSeg(raw, west) {
    const a = Array.from(raw);
    return { t: west, g: false, o: OPENERS.indexOf(a[a.length - 1]) >= 0, c: CLOSERS.indexOf(a[0]) >= 0 };
  }

  // 조사는 동사·명사에 붙은 단어여도 띄운다. 경성 읽기일 때만(经过 guò, 目的 dì는 단어 안에 남는다).
  const PARTICLE_READING = { '的': 'de5', '了': 'le5', '着': 'zhe5', '过': 'guo5', '吗': 'ma5', '呢': 'ne5', '吧': 'ba5' };

  // [from, end) 구간을 비용 합이 최소가 되게 끊는 표. take[k]는 from+k에서 시작하는 단어의 길이다. 목록에 없는 글자는 UNKNOWN_COST 한 글자다.
  // 왼쪽부터 최장일치로 끊으면 목록에 같이 있는 짧은 조각(谁知·不知·这本)에 걸려 谁知/道처럼 끊긴다.
  // 뒤에서부터 채우므로 take[k]는 [from+k, end)를 따로 푼 결과와 같다 — 덩어리마다 한 번만 풀어 위치마다 꺼내 쓴다(위치마다 새로 풀면 문장부호 없는 긴 글에서 글자 수의 제곱으로 느려진다).
  function _bestTake(simp, from, end, show) {
    const n = end - from;
    const best = new Array(n + 1);
    const take = new Array(n + 1);
    best[n] = 0;
    for (let i = n - 1; i >= 0; i--) {
      best[i] = best[i + 1] + UNKNOWN_COST;
      take[i] = 1;
      for (let len = Math.min(show ? _showMax : _wordMax, n - i); len >= 1; len--) {
        const w = simp.slice(from + i, from + i + len).join('');
        let c = _wordCost.get(w);
        if (c === undefined && show) c = _showCost.get(w);
        if (c === undefined) continue;
        // 같은 비용이면 긴 단어 쪽(앞에서 먼저 len이 큰 것부터 보므로 < 만 갱신)
        if (best[i + len] + c < best[i]) { best[i] = best[i + len] + c; take[i] = len; }
      }
    }
    return take;
  }

  // 수사·지시어 뒤 양사는 띄어 쓴다(GB/T 16159): 一杯水 yì bēi shuǐ. 단어 목록이 本名·杯水·首歌 같은 조각이나 一首歌째로 붙여 없는 말을 보이지 않게
  // 표시(_wordPieces)에서만 끊는다 — _bestTake·단어 목록은 읽기 쪽 가로채기 판정도 쓰므로 건드리지 않는다.
  const NUM_CH = new Set(Array.from('一二两三四五六七八九十百千万几这那每半某'));
  const MEASURE_CH = new Set(Array.from('杯首块张条本位名只头匹辆台座片页篇封场层顿遍趟瓶碗盘朵根幅份'));
  // 양사 글자로 시작하지만 한 단어인 것(양사에서 끊으면 안 되는 앞 두 글자). 这根本·一部分·这本来처럼 수사·지시어 뒤에 흔히 온다.
  const MEASURE_WORD_KEEP = new Set(['部分', '本来', '本身', '本质', '本人', '本地', '本领', '本事', '本能', '本钱', '本科', '根本', '条件', '条约', '条例', '名字', '名称', '名词', '名单', '名牌', '位置', '位于', '场合', '场所', '场面', '次要', '次序', '层次', '层面', '片面', '片刻', '页面', '篇幅', '封面', '封建', '座位', '座谈', '台湾', '台阶', '首先', '首都', '首相', '只有', '只要', '只是', '只好', '只能', '只见', '幅度', '头脑', '头发', '盘子', '瓶子', '张力']);
  // 수사부터 사전에 한 단어로 든 것 중 끊으면 안 되는 말(一次性·一块儿).
  const NUM_MEASURE_KEEP = new Set(['一块儿', '一阵子', '一次性', '一座座', '一张张']);

  // 읽기 계산은 그대로 두고 어디서 띄울지만 정한다: 목록의 비용 최소 분할. 단어 목록은 간체 기준이라 번체는 간체로 바꿔 맞춘다.
  // 조각 {p:표시 병음, w:원문 글자}. 한자 아닌 덩어리는 w가 빈 문자열이다.
  const DIGIT_RE = /^[零〇一二三四五六七八九十]$/;
  const _isAABB = (s, i) => i + 3 < s.length && s[i] === s[i + 1] && s[i + 2] === s[i + 3] && s[i] !== s[i + 2];
  function _wordPieces(tokens, style, chars) {
    const simp = tokens.map((t, k) => (t.han ? (t.t === '乾' && !_qianKept((tokens[k + 1] || {}).t || '', tokens.slice(k + 1, k + 6).map((x) => x.t).join('')) ? '干' : (_t2s.get(t.t) || t.t)) : t.t));
    // děi도 조사처럼 뒤 글자와 떼어 보인다 — 단어 목록의 得来(얻어 오다)에 你一定得来가 걸려 děilái로 붙지 않게. 목록에서 빼면 合得来까지 떨어져서 읽기로 가른다.
    const isParticle = (k) => PARTICLE_READING[simp[k] === '著' ? '着' : simp[k]] === tokens[k].p || (simp[k] === '得' && tokens[k].p === 'dei3') || (simp[k] === '个' && tokens[k].p === 'ge5') || (simp[k] === '为' && tokens[k].p === 'wei4' && simp[k - 1] === '华'); // 邹家华为(wèi)는 华为로 안 붙인다 · 양사 个(ge)도 떼어 一个人이 个人(gèrén)으로 붙어 보이지 않게(yí ge rén)
    const solid = (k) => tokens[k].han && tokens[k].p;
    const pieces = [];
    let cur = null;
    const flush = () => { if (cur) { pieces.push({ p: cur.syl.join(''), w: cur.w, segs: cur.syl.map((t, x) => ({ t, g: cur.gs[x], i: cur.ix[x], u: cur.us[x], l: cur.ls[x], s: cur.ns[x] })) }); cur = null; } };
    const add = (k) => {
      if (!cur) cur = { syl: [], gs: [], ix: [], us: [], ls: [], ns: [], w: '' };
      cur.w += tokens[k].t;
      // 儿화: 앞 음절 뒤에 r만 붙인다(shì r이 아니라 shìr). 조각 첫머리에 오면 앞 조각에 붙인다.
      if (tokens[k].p === 'r5') {
        if (cur.syl.length) cur.syl[cur.syl.length - 1] += 'r';
        else if (pieces.length) { const prev = pieces[pieces.length - 1]; prev.p += 'r'; prev.w += cur.w; prev.segs[prev.segs.length - 1].t += 'r'; cur = null; } else { cur.syl.push('r'); cur.gs.push(false); cur.ix.push(tokens[k].i); cur.us.push(false); cur.ls.push(false); cur.ns.push(''); }
        return;
      }
      const syl = _format(tokens[k].p, style);
      // a·o·e로 시작하는 음절이 단어 안에서 앞 음절 뒤에 오면 ’로 경계를 보인다(Xī’ān).
      cur.syl.push(cur.syl.length && 'aoe'.indexOf(tokens[k].p.charAt(0)) >= 0 ? '’' + syl : syl);
      cur.gs.push(!!tokens[k].g);
      cur.ix.push(tokens[k].i);
      cur.us.push(!!tokens[k].u);
      cur.ls.push(!!tokens[k].l);
      cur.ns.push(tokens[k].p);
    };
    let i = 0;
    let runFrom = -1;
    let runEnd = -1;
    let runTake = null;
    while (i < tokens.length) {
      if (!solid(i)) {
        const s = _otherText(tokens[i].t, chars, tokens[i].at ?? tokens[i].i, style, 'word');
        if (s) pieces.push({ p: s, w: '', segs: [_punctSeg(tokens[i].t.trim(), s)] });
        i++;
        continue;
      }
      let end = i;
      while (end < tokens.length && solid(end)) end++;
      if (end !== runEnd || i < runFrom) { runFrom = i; runEnd = end; runTake = _bestTake(simp, i, end, true); }
      let len = runTake[i - runFrom];
      // 曲子弹: 읽기에서 子弹을 가른 자리는 표시도 曲子 / 弹으로 끊는다
      if (len === 2 && simp[i] === '处' && simp[i + 1] === '在' && tokens[i].p === 'chu4') len = 1;
      if (simp[i + 1] === '子' && simp[i + 2] === '弹' && i + 2 < end && tokens[i + 2].p === 'tan2') len = 2;
      // 提升为准将: 분할의 为准|将을 为|准将으로. 읽기가 jiàng으로 정해진 자리만(以…为准将은 jiāng이라 为准 그대로)
      if (simp[i] === '为' && simp[i + 1] === '准' && simp[i + 2] === '将' && tokens[i + 2].p === 'jiang4') len = 1;
      else if (simp[i] === '准' && simp[i + 1] === '将' && tokens[i + 1].p === 'jiang4') len = 2;
      // 계급의 校가 xiao4로 정해진 경우 校正 대신 大校·上校·中校·少校를 표시용으로 묶는다.
      if (i + 1 < end && tokens[i + 1].p === 'xiao4' && _rankThenZheng(simp, i + 1)) len = 2;
      // 高高兴兴·老老实实: 분할이 高高|兴兴·老老|实实로 갈려 gāo gāoxìng xìng으로 보이지 않게, AB(高兴)가 단어이면 AABB를 한 덩어리로 보인다
      if (_isAABB(simp, i) && i + 3 < end && len < 4 && _wordCost.has(simp[i] + simp[i + 2])) len = 4;
      // 百分之十二: 목록의 百分之十이 뒤 숫자를 끊는다
      if (len >= 3 && simp[i + len - 1] === '十' && simp[i + len - 2] === '之' && DIGIT_RE.test(simp[i + len] || '')) len -= 1;
      // 大火把房子烧了: 大|火把가 아니라 大火|把. 양사 뒤의 大火把(큰 횃불)는 그대로
      if (len === 1 && simp[i] === '大' && simp[i + 1] === '火' && simp[i + 2] === '把' && !has('个只支根束', simp[i - 1] || '')) len = 2;
      // 调个头·点个头: 个头(몸집)가 아니다
      if (len >= 2 && simp[i] === '个' && WORD_BLOCK['个头'](simp, i) && simp[i + 1] === '头') len = 1;
      // 复数 们은 앞말에 붙인다(孩子们 háizimen). 단어 목록에 없어 홀로 남는 경우만 여기 온다.
      if (simp[i] === '们' && i > 0 && solid(i - 1) && pieces.length && pieces[pieces.length - 1].w) {
        const prev = pieces[pieces.length - 1];
        const syl = _format(tokens[i].p, style);
        prev.p += syl;
        prev.w += tokens[i].t;
        prev.segs.push({ t: syl, g: !!tokens[i].g, i: tokens[i].i, u: !!tokens[i].u, l: !!tokens[i].l, s: tokens[i].p });
        i++;
        continue;
      }
      // 能不能·是不是: A不A 가운데 경성 不가 뒤 단어(不能·不是)에 붙어 néng bunéng으로 보이지 않게 뗀다
      if (len >= 2 && simp[i] === '不' && tokens[i].p === 'bu5' && i > 0 && simp[i - 1] === simp[i + 1]) len = 1;
      // 操场上·展览馆里: 분할이 操|场上·展览|馆里처럼 방위사 앞 글자를 끌어가면, 앞 조각 + 그 글자가 단어일 때 방위사만 뗀다(표시만, 읽기는 그대로)
      else if (i + len + 1 < end && runTake[i + len - runFrom] === 2 && has('上下里中内外前后边', simp[i + len + 1]) && (_wordCost.has(simp.slice(i, i + len + 1).join('')) || _words.has(simp.slice(i, i + len + 1).join('')))) len += 1;
      // 겹친 동사는 붙여 쓴다(shuōshuo·dòngdong). 단어 목록에 AA가 없거나 看|看书로 갈려도 경성인 둘은 한 덩어리 — 앞 단어에 걸친 겹침(小说|说明)은 여기까지 오지 않는다
      if (len === 1 && i + 1 < end && simp[i + 1] === simp[i] && REDUP_VERBS.has(simp[i]) && /5$/.test(tokens[i + 1].p)) len = 2;
      if (len >= 2 && i > 0 && solid(i - 1) && NUM_CH.has(simp[i - 1]) && MEASURE_CH.has(simp[i]) && !MEASURE_WORD_KEEP.has(simp[i] + simp[i + 1])) len = 1;
      else if (len >= 3 && NUM_CH.has(simp[i]) && MEASURE_CH.has(simp[i + 1]) && !NUM_MEASURE_KEEP.has(simp.slice(i, i + len).join('')) && !MEASURE_WORD_KEEP.has(simp[i + 1] + simp[i + 2])) len = 1;
      // 唯一一|次·统一一|下: 목록의 唯一一 같은 덩어리는 끝 一(수사)만 떼어 wéiyī yí cì로 보인다
      if (len >= 3 && simp[i + len - 1] === '一' && simp[i + len - 2] === '一') len -= 1;
      // 是不是·好不好·看一看: 단어 목록에 세 글자로 든 A不A·A一A도 가운데가 경성이면 셋으로 뗀다(shì bu shì)
      if (len === 3 && simp[i] === simp[i + 2] && ((simp[i + 1] === '不' && tokens[i + 1].p === 'bu5') || (simp[i + 1] === '一' && tokens[i + 1].p === 'yi5'))) len = 1;
      // 단어 목록의 十分(매우)·不快·在家·效应이 문장에선 다른 말의 일부일 때 뗀다(표시만): 九十分은 九十|分, 还不快来는 不|快, 在家里는 在|家里.
      if (len === 2 && simp[i] === '为' && simp[i + 1] === '准' && simp[i + 2] === '备') len = 1;
      if (len === 1 && simp[i] === '有' && simp[i + 1] === '效' && simp[i + 2] === '应' && !has('没无具', simp[i - 1] || '')) len = 2; // 有效应对: 效应(효과)에 묶여 有/效应/对로 끊기던 것. 产生了效应·蝴蝶效应은 앞이 有가 아니라 그대로
      else if (len === 1 && has('一二两三四五六七八九', simp[i]) && simp[i + 1] === '十' && simp[i + 2] === '分' && !has('钟之', simp[i + 3] || '')) len = 2;
      else if (len === 2 && simp[i] === '不' && simp[i + 1] === '快' && i > 0 && has('还就也又再都', simp[i - 1])) len = 1;
      else if (len === 2 && simp[i] === '在' && simp[i + 1] === '家' && simp[i + 2] === '里') len = 1;
      else if (len === 1 && simp[i] === '家' && simp[i + 1] === '里' && i > 0 && simp[i - 1] === '在') len = 2;
      // 11~99는 한 덩어리(GB/T 16159): sānshíliù·shíqī. 第十六은 第를 떼고, 一百二十三은 백 단위에서 끊긴 二十三만 붙인다
      if (simp[i] === '第' && simp[i + 1] === '十' && DIGIT_RE.test(simp[i + 2] || '')) len = 1;
      else if (!DIGIT_RE.test(simp[i - 1] || '') || simp[i - 1] === '零') {
        const m = new RegExp('^[' + (has('百千万零', simp[i - 1] || '') ? '一' : '') + '二三四五六七八九]?十[一二三四五六七八九]?').exec(simp.slice(i, i + 3).join('')); // 一百一十·一千零一十은 一十까지
        if (m && m[0].length >= 2 && i + m[0].length <= end && !DIGIT_RE.test(simp[i + m[0].length] || '') && !(m[0].endsWith('一') && has('样起些般同直定切路生世半旦再向', simp[i + m[0].length] || ''))) len = m[0].length; // 百分之九十一样은 九十 + 一样
      }
      // 단어 안에서 매칭한 뒤 조사만 떼어 낸다(太棒了 → 太棒 / 了). 전치사·접속사처럼 굳은 말(为了·沿着)은 그대로 둔다.
      const glued = len >= 2 && _wordGlue.has(simp.slice(i, i + len).join(''));
      for (let k = i; k < i + len; k++) {
        if (!glued && isParticle(k)) { flush(); add(k); flush(); } else add(k);
      }
      flush();
      i += len;
    }
    return pieces;
  }

  // 단어 단위로 끊은 원문 조각(한자 아닌 것은 빈 문자열이라 빠진다). 띄어쓰기 고정 테스트와 jieba 비교용.
  function wordCut(text) {
    const tokens = readings(text);
    return _loadWordSet() ? _wordPieces(tokens, 'mark', Array.from(text)).filter((x) => x.w).map((x) => x.w) : [];
  }

  // 'mark'(성조 부호) | 'num'(숫자) | 'none'(성조 없음). 한자가 하나도 없으면 ''(영어 단어에 병음이 붙지 않게).
  // unit='word'면 단어 목록이 있을 때 단어 단위로 붙여 쓴다(GB/T 16159), 그 밖에는 글자마다 띄운다.
  // 띄어 쓸 조각 배열 [{p:병음, segs:[{t, g}]}]. segs는 조각 안 음절별 조각(g=추측한 읽기, u=사용자가 고친 읽기, l=다른 문장에서 배워 옮겨 적용한 읽기, i=글자 위치, s=숫자 성조 병음). 한자가 없으면 [].
  // hide(글자 위치 Set)는 화면에서 숨긴 글자(괄호 안)다. 읽기는 원문 전체로 계산해야 예외 표·내 수정의 문장 키와 위치가 맞아서, 표시 때만 뺀다.
  function _pieces(text, style, unit, hide) {
    let tokens = readings(text);
    let chars = Array.from(text);
    if (hide && hide.size) {
      tokens = _withoutHidden(tokens, hide);
      chars = chars.filter((c, k) => !hide.has(k));
    }
    if (unit === 'word' && _loadWordSet()) {
      return tokens.some((t) => t.han && t.p) ? _wordPieces(tokens, style, chars) : [];
    }
    const parts = [];
    let any = false;
    tokens.forEach((t) => {
      if (t.han && t.p === 'r5' && any && parts.length) { // 儿화: shì r이 아니라 shìr
        const last = parts[parts.length - 1];
        last.p += 'r';
        last.segs[last.segs.length - 1].t += 'r';
      } else if (t.han && t.p) {
        any = true;
        const p = _format(t.p, style);
        parts.push({ p, segs: [{ t: p, g: !!t.g, i: t.i, u: !!t.u, l: !!t.l, s: t.p }] });
      } else {
        const s = _otherText(t.t, chars, t.at ?? t.i, style, 'char');
        if (s) parts.push({ p: s, segs: [_punctSeg(t.t.trim(), s)] });
      }
    });
    return any ? parts : [];
  }

  function _withoutHidden(tokens, hide) {
    const out = [];
    let at = 0;
    tokens.forEach((t) => {
      const kept = Array.from(t.t).filter((c, j) => !hide.has(t.i + j)).join('');
      if (t.han ? kept : kept.trim()) out.push(Object.assign({}, t, { t: kept, at }));
      at += Array.from(kept).length;
    });
    return out;
  }

  function convert(text, style, unit, hide) {
    return _pieces(text, style, unit, hide).map((x) => x.p).join(' ');
  }

  // 화면용: 조각마다 음절 조각 목록(g=단어 표가 못 잡아 규칙·기본 읽기로 정한 자리). convert와 글자 하나 다르지 않다.
  function convertMarked(text, style, unit, hide) {
    return _pieces(text, style, unit, hide).map((x) => x.segs);
  }

  function attribution() { return ATTRIBUTION; }

  P.setData = setData;
  P.weiFeatures = weiFeatures;
  P.readings = readings;
  P.convert = convert;
  P.convertMarked = convertMarked;
  P.wordCut = wordCut;
  P.toMark = toMark;
  P.fromMark = fromMark;
  P.charReadings = charReadings;
  P.formatSyl = _format;
  P.setFixes = setFixes;
  P.hasGuess = hasGuess;
  P.guessSlots = guessSlots;
  P.parseFixes = parseFixes;
  P.parseFixesText = parseFixesText;
  P.parseEdits = parseEdits;
  P.sandhiSyl = sandhiSyl;
  P.attribution = attribution;

  /* global module */
  if (typeof module !== 'undefined' && module.exports) module.exports = P;
})();
