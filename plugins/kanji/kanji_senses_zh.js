/* =========================================================
 * kanji_senses_zh.js — 자주 쓰는 중국어 글자의 "병음별" 뜻(직접 관리하는 파일, 생성물 아님)
 * Unihan 뜻은 읽기와 뜻이 묶여 있지 않고(还 huán "돌려주다"가 없음) 가장 흔한 뜻이 빠진 글자가 있어(会 "할 줄 알다"),
 * 이 표에 있는 글자는 팝업이 Unihan 뜻 대신 이 뜻을 보인다. 파일을 지우면 예전 뜻으로 돌아간다.
 * 한 줄 = 글자, 병음, 한국어 뜻, 영어 뜻(탭 구분). 같은 글자는 흔한 읽기부터 이어서 적는다.
 * 병음은 kanji_data_zh.js의 후보에 있는 꼴 그대로 쓴다(tests/run-kanji-tests.js가 검사).
 * ========================================================= */
window.App = window.App || {};
window.App.Kanji = window.App.Kanji || {};
(function (K, raw) {
  let cache = null;
  Object.defineProperty(K, 'sensesZh', { configurable: true, enumerable: true, get() {
    if (cache) return cache;
    cache = {};
    raw.trim().split('\n').forEach((line) => {
      const [ch, pinyin, ko, en] = line.split('\t');
      (cache[ch] = cache[ch] || []).push({ pinyin, ko, en });
    });
    return cache;
  } });
})(window.App.Kanji, `
的	de	~의, ~한(꾸미는 말 뒤에 붙는 조사)	particle linking a modifier to a noun
的	dì	과녁, 목표(目的)	target, aim
的	dí	확실히, 참으로(的确)	really, truly
了	le	~했다(완료); ~하게 되었다(변화)	particle of completed action or change
了	liǎo	끝내다; ~할 수 있다/없다(吃不了)	to finish; (after 得/不) able or unable to
着	zhe	~하고 있다, ~한 채로	particle marking a continuing state or action
着	zháo	(동사 뒤) 목적을 이룸(睡着, 找着); 닿다; 불이 붙다	(after a verb) successfully; to touch; to catch fire
着	zhuó	입다; 닿다, 착수하다(着陆, 着手)	to wear; to touch, to set about
着	zhāo	(바둑·장기의) 수; 꾀	move (in chess); trick
得	de	~하는 정도가 ~하다(跑得快)	particle linking a verb to its result or degree
得	dé	얻다, 받다; (병에) 걸리다	to get, obtain; to catch (an illness)
得	děi	~해야 한다	must, have to
地	de	~하게, ~히(동사를 꾸미는 조사)	particle marking an adverb
地	dì	땅, 바닥; 곳, 지역	ground, land; place
还	hái	아직, 여전히; 또, 더; 그런대로	still, yet; also, even more; fairly
还	huán	돌려주다, 갚다; 돌아가다	to return, give back; to go back
会	huì	할 줄 알다; ~할 것이다; 만나다, 모임	can, know how to; will, likely to; to meet, meeting
会	kuài	회계(会计)	accounting (in 会计)
都	dōu	모두, 다; 벌써; ~조차	all; already; even
都	dū	수도, 큰 도시	capital, big city
就	jiù	곧, 바로; ~하면 ~하다; 오직	at once; then; only
要	yào	원하다; ~해야 한다; ~하려고 하다; 중요한	to want; must; to be going to; important
要	yāo	요구하다(要求)	to demand (in 要求)
可	kě	~해도 된다, ~할 만하다; 그러나	may, can, worth; but
没	méi	없다; ~하지 않았다	not have; did not
没	mò	가라앉다, 잠기다; 다하다	to sink, submerge; to end
是	shì	~이다; 맞다, 그렇다	to be; yes, correct
个	gè	개, 명(가장 흔한 단위); 낱낱의	general measure word; individual
那	nà	저, 그, 저것, 그것; 그러면	that; then, in that case
么	me	말끝에 붙는 글자(什么, 怎么, 这么)	suffix (in 什么, 怎么, 这么)
什	shén	무엇(什么)	what (in 什么)
什	shí	열; 여러 가지의(什锦)	ten; assorted
只	zhǐ	오직, 단지	only
只	zhī	마리(동물); 짝, 쪽(손·신발 등)	measure word for animals or one of a pair
里	lǐ	안, 속; 리(길이 단위, 500미터); 마을	inside; Chinese mile (500 m); neighborhood
后	hòu	뒤, 이후; 왕비, 황후	behind, after; empress
面	miàn	얼굴; 면, 표면, 쪽; 국수, 밀가루	face; surface, side; noodles, flour
发	fā	보내다; 생기다, 발생하다; 피어나다	to send out; to happen; to develop
发	fà	머리카락	hair
干	gàn	하다, 일하다; 줄기, 주요 부분	to do, work; trunk, main part
干	gān	마르다, 마른; 깨끗이 비우다; 관계되다	dry; to empty (a glass); to concern
长	cháng	길다; 길이; 장점	long; length; strong point
长	zhǎng	자라다, 생기다; 우두머리; 나이가 많은	to grow; head, chief; older
行	xíng	가다, 걷다; 하다; 좋다, 되다	to go, walk; to do; OK
行	háng	줄; 업종, 가게(银行)	row, line; trade, business firm
重	zhòng	무겁다; 중요하다, 심하다	heavy; important, serious
重	chóng	다시, 거듭; 겹	again; layer
好	hǎo	좋다; 잘; 매우; (동사 뒤) 다 되다	good; well; very; (after a verb) done
好	hào	좋아하다, 즐기다	to be fond of
为	wèi	~을 위해, ~ 때문에	for, because of
为	wéi	하다, 되다; ~이다, ~로 삼다	to do, become; to be, to take as
和	hé	~와, ~과; 평화, 조화; 합	and, with; peace, harmony; sum
和	hè	맞장구치다, 따라 부르다	to join in, chime in
和	huó	(가루를) 반죽하다	to knead, mix with water
和	hú	(마작에서) 나다, 패를 완성하다	to win a hand (mahjong)
中	zhōng	가운데, 안; 중국	middle, within; China
中	zhòng	맞히다; 당하다, 걸리다	to hit (a target); to be hit by, suffer
当	dāng	맡다, ~이 되다; ~할 때; 마땅히	to serve as; when; should
当	dàng	~로 여기다; 알맞은; 저당 잡히다	to regard as; proper; to pawn
种	zhǒng	종류; 씨앗	kind, type; seed
种	zhòng	심다, 재배하다	to plant, grow
少	shǎo	적다; 모자라다	few, little; to lack
少	shào	젊은, 어린	young
教	jiāo	가르치다	to teach
教	jiào	가르침, 교육; 종교	teaching, education; religion
觉	jué	느끼다; 깨닫다	to feel; to become aware
觉	jiào	잠(睡觉)	sleep (in 睡觉)
乐	lè	즐겁다, 기쁘다; 웃다	happy; to laugh
乐	yuè	음악	music
便	biàn	편리하다; 곧, 바로	convenient; then
便	pián	값이 싸다(便宜)	cheap (in 便宜)
调	diào	옮기다, 파견하다; 가락, 말투; 조사하다	to transfer; tune, tone; to investigate
调	tiáo	조절하다, 맞추다; 섞다	to adjust; to mix
空	kōng	비다; 하늘; 헛되이	empty; sky; in vain
空	kòng	비우다; 틈, 짬, 빈자리	to leave empty; free time, space
难	nán	어렵다; ~하기 힘들다	difficult; hard to
难	nàn	재난, 불행; 따지다	disaster; to blame
相	xiāng	서로	each other
相	xiàng	겉모습, 사진; 재상	appearance, photo; prime minister
应	yīng	마땅히 ~해야 한다; 대답하다	should; to answer
应	yìng	응하다, 대답하다; 대처하다	to respond; to deal with
数	shù	수, 숫자; 몇	number; several
数	shǔ	세다; 손꼽히다	to count; to rank
量	liàng	양, 수량; 헤아리다	quantity; to estimate
量	liáng	재다	to measure
分	fēn	나누다; 분(시간); 점수; 펀(돈)	to divide; minute; point, score; fen (money)
分	fèn	성분; 본분, 정도	component; duty, limit
处	chù	곳, 장소; 부서	place; department
处	chǔ	처리하다; 함께 지내다; ~에 놓이다	to handle; to get along; to be situated
差	chà	다르다; 모자라다; 나쁘다	to differ; to be short of; poor
差	chā	차이; 어긋남	difference; error
差	chāi	보내다; 출장, 맡은 일	to send; errand, business trip
传	chuán	전하다; 퍼지다	to pass on; to spread
传	zhuàn	전기, 이야기	biography, story
弹	tán	(악기를) 치다; 튕기다; 탄력	to play (an instrument); to spring; elastic
弹	dàn	총알, 폭탄	bullet, bomb
更	gèng	더, 더욱	more, even more
更	gēng	바꾸다, 고치다	to change, replace
假	jiǎ	가짜의, 거짓의; 만약	fake, false; if
假	jià	휴가, 방학	holiday, leave
间	jiān	사이; 방, 칸(방을 세는 단위)	between; room, measure word for rooms
间	jiàn	틈; 사이를 떼다, 끼어들다	gap; to separate
将	jiāng	~할 것이다; ~을(把와 같은 뜻)	will; (literary) same as 把
将	jiàng	장군, 장수	general
角	jiǎo	뿔; 각, 모서리; 자오(돈)	horn; angle, corner; jiao (money)
角	jué	배역, 역할; 겨루다	role; to compete
结	jié	맺다, 묶다; 매듭; 끝맺다	to tie; knot; to conclude
结	jiē	열매를 맺다; 튼튼하다(结实)	to bear fruit; sturdy (in 结实)
落	luò	떨어지다; 뒤처지다	to fall; to lag behind
落	là	빠뜨리다, 두고 오다	to leave out, leave behind
切	qiē	자르다, 썰다	to cut, slice
切	qiè	꼭 맞다; 절실하다; 모든 것(一切)	to fit closely; urgent; all (in 一切)
倒	dǎo	넘어지다; 바꾸다; 망하다	to fall over; to change; to go bankrupt
倒	dào	거꾸로; 붓다, 따르다; 오히려	upside down; to pour; on the contrary
背	bèi	등; 뒷면; 외우다; 저버리다	back; reverse side; to memorize; to betray
背	bēi	(등에) 지다, 메다	to carry on the back
把	bǎ	~을(목적어를 앞으로 끌어내는 말); 쥐다; 자루	marks a moved object; to hold; measure word
把	bà	손잡이, 자루	handle
给	gěi	주다; ~에게	to give; to, for
给	jǐ	공급하다; 넉넉하다	to supply; ample
过	guò	지나다, 건너다; 보내다; ~한 적이 있다	to pass, cross; to spend (time); have ever done
看	kàn	보다; ~라고 생각하다; 방문하다	to look, read; to think; to visit
看	kān	지키다, 돌보다	to look after, guard
几	jǐ	몇	how many, several
几	jī	거의(几乎); 작은 탁자	almost (in 几乎); small table
系	xì	계통, 관계; 학과; ~이다	system, relation; department; to be
系	jì	매다, 묶다	to tie, fasten
离	lí	떠나다, 헤어지다; ~에서, ~까지(거리)	to leave; (distance) from
别	bié	~하지 마라; 다른; 헤어지다	don't; other; to part
对	duì	맞다; ~에 대해, ~에게; 짝, 쌍; 마주하다	correct; toward, about; pair; to face
才	cái	겨우, 비로소, 막; 재능	only, not until, just; talent
曾	céng	일찍이, ~한 적이 있다	once, formerly
曾	zēng	증조(曾祖)의; 성씨	great-grand-; surname
但	dàn	그러나; 다만	but; only
像	xiàng	닮다, ~와 같다; 그림, 모습	to resemble, like; image
他	tā	그, 그 사람(남자)	he, him
它	tā	그것(사물·동물)	it
怎	zěn	어떻게, 왜(怎么)	how, why (in 怎么)
打	dǎ	치다, 때리다; (전화를) 걸다; (놀이를) 하다	to hit; to make (a call); to play
打	dá	다스(12개)	dozen
称	chēng	부르다; 말하다; 무게를 달다	to call; to state; to weigh
称	chèn	어울리다, 맞다	to suit, match
参	cān	참가하다; 참고하다	to take part; to consult
参	shēn	인삼	ginseng
参	cēn	들쭉날쭉하다(参差)	uneven (in 参差)
宿	sù	묵다, 자다	to stay overnight
宿	xiǔ	밤(하룻밤, 이틀 밤을 세는 말)	measure word for nights
宿	xiù	별자리	constellation
朝	cháo	~을 향하여; 왕조	toward; dynasty
朝	zhāo	아침	morning
供	gōng	대 주다, 공급하다	to supply
供	gòng	자백하다; 제물을 바치다	to confess; to make offerings
兴	xīng	일어나다, 흥하다; 유행하다	to rise, prosper; to be popular
兴	xìng	흥미, 즐거움	interest, excitement
血	xuè	피(글말, 합성어)	blood (literary, in compounds)
血	xiě	피(입말, 홀로 쓸 때)	blood (spoken, used alone)
露	lù	이슬; 드러내다(글말)	dew; to reveal (literary)
露	lòu	드러나다, 드러내다(입말)	to show, reveal (spoken)
似	sì	닮다; ~인 듯하다	to resemble; to seem
似	shì	~와 같다(似的)	as if (in 似的)
强	qiáng	강하다; 낫다	strong; better
强	qiǎng	억지로, 무리하게	to force; reluctantly
强	jiàng	고집이 세다(倔强)	stubborn (in 倔强)
冲	chōng	돌진하다; 물로 씻다, 타다	to rush; to rinse, brew
冲	chòng	~을 향해; (냄새·기세가) 세다	toward; strong, pungent
漂	piào	예쁘다(漂亮)	pretty (in 漂亮)
漂	piāo	떠다니다	to float
漂	piǎo	희게 하다, 헹구다	to bleach, rinse
尽	jìn	다하다, 다 쓰다; 모두	to exhaust, use up; all
尽	jǐn	될 수 있는 대로(尽量); ~일지라도(尽管)	as far as possible (in 尽量); although (in 尽管)
宁	níng	편안하다, 고요하다	peaceful, calm
宁	nìng	차라리 ~할지언정	would rather
奇	qí	이상하다, 신기하다; 매우	strange, rare; very
奇	jī	홀수	odd (number)
铺	pū	펴다, 깔다	to spread, lay
铺	pù	가게; 침대, 잠자리	shop; bed
圈	quān	동그라미, 고리; 에워싸다	circle; to surround
圈	juàn	(가축) 우리	pen, sty
载	zài	싣다, 나르다; 가득하다	to carry, load; to be full of
载	zǎi	해, 년; 기록하다	year; to record
散	sàn	흩어지다; 헤어지다, 뿌리다	to scatter; to break up, distribute
散	sǎn	느슨하다, 흩어진; 가루약	loose; medicinal powder
卷	juǎn	말다; 두루마리, 롤	to roll up; roll
卷	juàn	책의 권; 시험지	volume; exam paper
曲	qū	굽다, 구부러지다	bent, crooked
曲	qǔ	노래, 곡	song, tune
片	piàn	조각, 편; 얇게 썬 것; 넓은 면적을 세는 말	slice, piece; flake; measure word for an expanse
片	piān	영화·사진의 필름(입말)	film, movie (spoken)
担	dān	메다; 책임지다, 맡다	to carry on the shoulder; to undertake
担	dàn	짐; 멜대로 멘 짐을 세는 말	load; measure word for loads
挑	tiāo	고르다; 멜대로 메다	to choose; to carry on a pole
挑	tiǎo	돋우다, 부추기다	to raise, provoke
炸	zhà	터지다, 폭파하다	to explode, bomb
炸	zhá	기름에 튀기다	to deep-fry
累	lèi	피곤하다, 지치다	tired
累	lěi	쌓다, 거듭하다; 연루되다	to accumulate; to involve
累	léi	주렁주렁 달린 모양; 거추장스럽다(累赘)	in clusters; burdensome (in 累赘)
闷	mèn	답답하다, 우울하다	depressed, bored
闷	mēn	(공기가) 답답하다, 후덥지근하다; 뜸 들이다	stuffy; to cover tightly
模	mó	본보기; 본뜨다, 흉내 내다	model; to imitate
模	mú	틀, 거푸집; 모양(模样)	mold; appearance (in 模样)
泊	bó	배를 대다, 머무르다	to moor, anchor
泊	pō	호수(湖泊)	lake (in 湖泊)
薄	báo	얇다; (맛이) 묽다	thin; weak (taste)
薄	bó	적다, 약하다; 업신여기다	slight, meager; to belittle
薄	bò	박하(薄荷)	mint (in 薄荷)
咽	yàn	삼키다	to swallow
咽	yān	목구멍, 인두	throat, pharynx
咽	yè	목이 메다(哽咽)	to choke with sobs
冠	guàn	으뜸(冠军); 관을 쓰다	first place (in 冠军); to put on a hat
冠	guān	관, 모자; 볏	hat, crown; crest
号	hào	번호; 이름, 표시; 날짜	number; name, sign; date
号	háo	울부짖다, 소리치다	to howl, yell
缝	féng	꿰매다	to sew
缝	fèng	틈, 갈라진 금	crack, seam
划	huá	배를 젓다; 긋다, 베다; 수지가 맞다	to row; to scratch, cut; worthwhile
划	huà	나누다, 구분하다; 계획하다	to divide, delimit; to plan
率	shuài	이끌다; 경솔하다, 솔직하다	to lead; rash, frank
率	lǜ	비율	rate, ratio
卡	kǎ	카드; 트럭; 칼로리	card; truck; calorie
卡	qiǎ	끼다, 걸리다; 검문소(关卡)	to get stuck; checkpoint (in 关卡)
`);
