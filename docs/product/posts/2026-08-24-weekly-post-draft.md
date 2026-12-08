# 投稿案 週次バッチ — 2026-08-24 〜 2026-08-30（翌週分）

前回バッチ（BR-15〜BR-18 / PE-11〜PE-13 / JP-03）は
[2026-08-17-weekly-post-draft.md](2026-08-17-weekly-post-draft.md) を参照。
今回は BR-19〜BR-22 / PE-14〜PE-16 / JP-04 の8件。前回の「次回への申し送り」通り、
`scorekeeper` の `offline use` をペルー側で対訳展開（PE-14、BR-17と対）し、
`association staff`（kenjinkai/文化協会）を awareness から conversion 段階へ進めた
（BR-19/PE-15、BR-16/PE-12 の続き）。
併せて、academy owner・parent・team manager・coach の各ペルソナについて、
これまで手つかずだったファネル段階（conversion・trial・awareness）を埋めた。
JPシリーズは、これまでの awareness/community 一辺倒から離れ、
「紹介していいのか迷う」という紹介者側の心理的ハードルに答える回とした。

出典: [south-america-nikkei-gtm.md](../south-america-nikkei-gtm.md), [target-users.md](../target-users.md),
[whatsapp-commerce-sharing-roadmap.md](../whatsapp-commerce-sharing-roadmap.md),
[monitor-program.md](../monitor-program.md)（現時点はモニター検証段階のため、既存導入実績を断定する表現は使わない）。

制約遵守メモ:
- 現地語で実用価値を先に伝え、日本語/日系性は補助（強調は JP-04 と association staff 向け2件のみ）。
- GameChanger等との正面比較なし。
- Manus Eligible は全件 Facebook/Instagram（Meta系）主導のため true。
- モニター検証段階（[monitor-program.md](../monitor-program.md)）につき、実績断定は避ける。特に BR-19/PE-15
  （association staff conversion）は「すでに多くの団体が導入済み」であるかのような表現をしない。
- オフライン挙動（PE-14）は [whatsapp-commerce-sharing-roadmap.md](../whatsapp-commerce-sharing-roadmap.md) の仕様に
  BR-17 と同じ精度で合わせる：試合中はオフラインで端末に保存されるのみで、「自動同期」等の未実装機能は主張しない。
  共有・送信はオンライン復帰後という前提を守る。
- JP-04 は「検証段階」の文言を保持し、導入や費用発生を確約する表現を使わない。

---

## Notion DB 貼り付け用テーブル

| ID | Title | Language | Country | Persona | Primary Channel | Secondary Channel | Manus Eligible | Funnel Stage | Content Type | Japanese Heritage Angle | Local Trust Hook | CTA Type |
|---|---|---|---|---|---|---|---|---|---|---|---|---|
| BR-19 | Já vimos como registrar a história da associação. Que tal começar pelo próximo jogo? | pt-BR | Brazil | association staff (kenjinkai / associação cultural) | Facebook | Instagram | true | conversion | use case | strong | community | whatsapp inquiry |
| BR-20 | Categoria de base e categoria avançada, no mesmo app. Bora configurar o time? | pt-BR | Brazil | academy owner | Facebook | Instagram | true | conversion | feature | light | community | whatsapp inquiry |
| BR-21 | No próximo jogo do seu filho ou filha, experimente acompanhar pelo app | pt-BR | Brazil | parent | Instagram | Facebook | true | trial | tutorial | light | family | try pwa |
| BR-22 | Gerenciar vários jogos do time em cadernos separados dá trabalho. Existe outro jeito | pt-BR | Brazil | team manager | Facebook | Instagram | true | awareness | use case | none | record keeping | whatsapp inquiry |
| PE-14 | ¿Sin señal en la cancha? El registro se sigue guardando igual | es-LATAM | Peru | scorekeeper | Instagram | Facebook | true | trial | tutorial | none | offline use | try pwa |
| PE-15 | Ya vimos cómo guardar la historia de la asociación. ¿Empezamos por el próximo partido? | es-LATAM | Peru | association staff (kenjinkai / asociación cultural) | Facebook | Instagram | true | conversion | use case | strong | community | whatsapp inquiry |
| PE-16 | De la libreta al celular, ¿empezamos con el próximo partido de tu equipo? | es-LATAM | Peru | coach | Instagram | Facebook | true | conversion | feature | light | discipline | whatsapp inquiry |
| JP-04 | 「紹介していいのかどうか迷う」という方へ | ja | Japan | association staff / supporter（紹介者） | Facebook | Instagram | true | interest | community | strong | Japan connection | community intro |

---

## 投稿詳細

### BR-19 — association staff (kenjinkai / associação cultural) / Brazil / pt-BR
- **Funnel Stage**: conversion
- **Content Type**: use case
- **Post Copy**:
  > Há pouco tempo, mostramos como os jogos registrados no app ajudam a guardar a história de kenjinkais e associações nikkeis.
  >
  > Se a sua associação quer começar a organizar esse registro, dá pra começar já no próximo jogo do time, sem depender de um arquivo físico.
  >
  > Chama no WhatsApp e te ajudamos a configurar o primeiro registro. 🗂️⚾
- **WhatsApp CTA Text**: "Quer começar a registrar os jogos da sua associação? Chama no WhatsApp que te ajudamos a configurar o primeiro jogo."
- **Creative Brief**: Carrossel curto: quadro 1 recapitula a ideia de arquivo/memória (mesmo conceito do BR-16) → quadro 2 traz CTA de configuração com ícone de WhatsApp. Tom institucional e respeitoso, sem linguagem de venda agressiva. Não sugerir que já há muitas associações usando — foco é "comece a partir do próximo jogo".
- **Japanese Heritage Angle**: strong
- **Local Trust Hook**: community
- **Manus Instruction**: "Postar no Facebook (público de associações/kenjinkai/bunkyo), replicar no Instagram como carrossel. Este é o post de conversão que continua o BR-16 (awareness). Não afirmar adoção em massa — estamos em fase de validação com monitores. Aguardar Status = ready_for_manus."

---

### BR-20 — academy owner / Brazil / pt-BR
- **Funnel Stage**: conversion
- **Content Type**: feature
- **Post Copy**:
  > Já mostramos que dá pra usar o mesmo app tanto pra anotar só o placar quanto pra registrar detalhes de jogada, dependendo da categoria.
  >
  > Se a sua academia ou clube quer padronizar esse registro entre as categorias, dá pra começar a configurar isso agora, time por time.
  >
  > Chama no WhatsApp pra gente ver juntos como organizar as categorias da sua academia. 🧢⚾
- **WhatsApp CTA Text**: "Quer padronizar o registro entre as categorias da sua academia? Chama no WhatsApp que te ajudamos a configurar."
- **Creative Brief**: Tela dividida: categoria de base (registro simples de placar) de um lado, categoria avançada (registro detalhado de jogada) do outro, unidas por uma seta apontando pro mesmo app. CTA de WhatsApp sobreposto no fechamento.
- **Japanese Heritage Angle**: light
- **Local Trust Hook**: community
- **Manus Instruction**: "Postar no Facebook, replicar no Instagram. Este post avança o BR-11 (interest) para conversão — CTA convida a configurar o time agora, não apenas 'conhecer a função'."

---

### BR-21 — parent / Brazil / pt-BR
- **Funnel Stage**: trial
- **Content Type**: tutorial
- **Post Copy**:
  > Já falamos sobre receber o placar em imagem pra mandar pros avós no Japão.
  >
  > Que tal ir além: no próximo jogo do time, experimente acompanhar pelo app durante a partida, não só o resultado final?
  >
  > É só abrir o link, sem precisar instalar nada de loja de aplicativo. 📱⚾👨‍👩‍👧
- **WhatsApp CTA Text**: "Quer testar no próximo jogo do seu filho ou filha? Chama no WhatsApp que te mandamos o link."
- **Creative Brief**: Gravação de tela / filmagem calorosa: um dos pais na arquibancada acompanhando o jogo em tempo real pelo celular. Tom familiar, não técnico. Diferente do BR-12 (interest, foco na imagem final): aqui o eixo é experimentar acompanhar ao vivo.
- **Japanese Heritage Angle**: light
- **Local Trust Hook**: family
- **Manus Instruction**: "Postar como Reels no Instagram, replicar no Facebook. CTA é 'experimente no próximo jogo' (trial), não uma compra — apenas envio do link de acesso via WhatsApp."

---

### BR-22 — team manager / Brazil / pt-BR
- **Funnel Stage**: awareness
- **Content Type**: use case
- **Post Copy**:
  > Se você é responsável pelo time, sabe como é trabalhoso juntar caderno de jogo em jogo pra ter uma visão da temporada inteira.
  >
  > Registrando os jogos no app, essa visão consolidada da temporada vai se formando sozinha, partida por partida.
  >
  > Um jeito simples de conhecer como funciona, antes mesmo de decidir usar com o time inteiro. 📋⚾
- **WhatsApp CTA Text**: "Quer conhecer como funciona pro seu time? Chama no WhatsApp e te mostramos."
- **Creative Brief**: Problema/solução: pilha de cadernos de jogos separados → tela do app com visão consolidada da temporada. Tom introdutório, CTA suave ("conheça como funciona"), diferente do BR-18 (retenção, dirigido a quem já usa).
- **Japanese Heritage Angle**: none
- **Local Trust Hook**: record keeping
- **Manus Instruction**: "Postar no Facebook, replicar no Instagram. Este post é de descoberta (awareness) para team manager que ainda não conhece o app — não presumir uso prévio, diferente do BR-18."

---

### PE-14 — scorekeeper / Peru / es-LATAM
- **Funnel Stage**: trial
- **Content Type**: tutorial
- **Post Copy**:
  > ¿Tu cancha suele quedarse sin señal de internet? Eso no tiene que detener tu anotación.
  >
  > Mientras registras el partido, todo queda guardado en el mismo celular, aunque no haya internet. Cuando vuelva la conexión, compartes el resultado como siempre.
  >
  > Pruébalo en el próximo partido, aunque sea en una cancha sin señal. 📴📱⚾
- **WhatsApp CTA Text**: "¿Tu cancha suele quedarse sin señal? Escríbenos por WhatsApp y te explicamos cómo funciona el registro sin conexión."
- **Creative Brief**: Screen recording 8-12s: ícono de "sin conexión" en el celular + jugada anotada normalmente en pantalla; corte final mostrando el botón de compartir ya con la conexión de vuelta. No mostrar ningún indicador de "sincronización automática".
- **Japanese Heritage Angle**: none
- **Local Trust Hook**: offline use
- **Manus Instruction**: "Publicar como Reel en Instagram, replicar en Facebook. Es el par en español de BR-17 — mantener la misma precisión técnica: los datos quedan guardados en el aparato durante el partido; el envío/compartir es solo después de que vuelva la conexión. No afirmar sincronización automática en la nube."

---

### PE-15 — association staff (kenjinkai / asociación cultural) / Peru / es-LATAM
- **Funnel Stage**: conversion
- **Content Type**: use case
- **Post Copy**:
  > Hace poco mostramos cómo los partidos registrados en la app ayudan a guardar la historia de los kenjinkai y asociaciones nikkei.
  >
  > Si tu asociación quiere empezar a organizar ese registro, se puede comenzar desde el próximo partido del equipo, sin depender de un archivo físico.
  >
  > Escríbenos por WhatsApp y te ayudamos a configurar el primer registro. 🗂️⚾
- **WhatsApp CTA Text**: "¿Quieres empezar a registrar los partidos de tu asociación? Escríbenos por WhatsApp y te ayudamos a configurar el primer partido."
- **Creative Brief**: Par en español de BR-19: cuadro 1 recapitula memoria/archivo (mismo concepto de PE-12) → cuadro 2 con CTA de configuración y WhatsApp. Tono institucional, sin sugerir adopción masiva ya existente.
- **Japanese Heritage Angle**: strong
- **Local Trust Hook**: community
- **Manus Instruction**: "Publicar en Facebook (asociaciones/kenjinkai), replicar en Instagram como carrusel. Continúa PE-12 (awareness) hacia conversión. No afirmar adopción masiva — estamos en fase de validación con monitores."

---

### PE-16 — coach / Peru / es-LATAM
- **Funnel Stage**: conversion
- **Content Type**: feature
- **Post Copy**:
  > Ya contamos cómo varios entrenadores pasaron de la libreta al celular para anotar sus partidos.
  >
  > Si quieres probarlo con tu equipo, se puede empezar desde el próximo partido: solo necesitas el celular y el enlace de la app.
  >
  > Escríbenos por WhatsApp y coordinamos el primer registro juntos. ⚾📱
- **WhatsApp CTA Text**: "¿Quieres empezar a anotar los partidos de tu equipo? Escríbenos por WhatsApp y coordinamos el próximo partido."
- **Creative Brief**: Entrenador al borde de la cancha anotando una jugada en vivo, actitud tranquila y segura. CTA de WhatsApp superpuesto al cierre. Distinto de PE-07 (trial/testimonio): aquí el eje es la invitación directa a empezar.
- **Japanese Heritage Angle**: light
- **Local Trust Hook**: discipline
- **Manus Instruction**: "Publicar como Reel en Instagram, replicar en Facebook. Avanza PE-07 (trial) hacia conversión — el CTA invita a coordinar el próximo partido, no solo a 'conocer la experiencia de otros entrenadores'."

---

### JP-04 — association staff / supporter（紹介者）/ Japan / ja
- **Funnel Stage**: interest
- **Content Type**: community
- **Post Copy**:
  > これまで、ブラジル・ペルーの日系野球チームや、県人会・文化協会とのつながりを広げたいとお伝えしてきました。
  >
  > 「紹介していいものか分からない」「まだ検証段階と聞いたけど大丈夫か」というお声もいただいています。
  >
  > 現時点はあくまで実戦モニターによる検証段階で、無理な導入や費用の発生を前提にした紹介ではありません。まずは知り合いの団体につないでいただき、WhatsAppやFacebookメッセージで直接やり取りできる状態を作れれば十分です。
  >
  > 心当たりのある方は、気軽にご連絡ください。
- **WhatsApp CTA Text**: "「紹介してみようか迷っている」という段階でも構いません。WhatsAppまたはFacebookメッセージでお気軽にご連絡ください。"
- **Creative Brief**: 静止画テキストカルーセル、Q&A形式（迷いの声 → 回答の順）。装飾を抑え、誠実さが伝わるシンプルなデザイン。前回までの振り返り部分は短く、Q&Aに紙面を割く。
- **Japanese Heritage Angle**: strong
- **Local Trust Hook**: Japan connection
- **Manus Instruction**: "Facebookに投稿、Instagramにはキャプション短縮版で転載。CTAはコメントまたはメッセージでの紹介依頼。『検証段階』の文言を削らないこと。導入や費用発生を確約するような表現に書き換えないこと。JP-01〜03と異なり、今回は紹介者側の心理的ハードルに答える内容である点を保つこと。"

---

## 次回への申し送り

- 今回は前回の申し送り通り、`scorekeeper` の `offline use` をペルー側（PE-14）で展開し、BR-17と対訳ペアが揃った。
  `association staff`（kenjinkai/文化協会）は awareness（BR-16/PE-12）→ conversion（BR-19/PE-15）まで進み、
  ブラジル・ペルー双方でこのペルソナの導線が一巡した。
- `academy owner`（BR-20）、`coach`（PE-16）を interest/trial から conversion 段階へ進めた。`parent`（BR-21）は
  ブラジル側で初めて trial 段階を扱い、`team manager`（BR-22）はブラジル側で初めて awareness 段階を扱った。
  これで主要6ペルソナ（監督・コーチ／スコア係・チームマネージャー／アカデミー運営者／保護者／若手選手／
  県人会・文化協会）は、ブラジル・ペルーそれぞれで awareness〜retention の複数段階をおおむね一巡した。
- JPシリーズは JP-01〜03 の awareness/community 一辺倒から離れ、JP-04で紹介者側の心理的ハードルに答える内容にした。
  次バッチでは、JPシリーズを「紹介後に何が起きるか（WhatsAppでの実際のやり取りの流れ）」を具体的に見せる回に
  進めることを検討したい（誇張なし・検証段階の文言維持を継続）。
- 次バッチ候補:
  - `player` のブラジル・ペルー双方における awareness 段階（現状 interest/conversion のみで、入口の awareness が未着手）。
  - `parent` のペルー側 conversion 段階（ペルーは awareness/trial/retentionのみで conversion が未着手）。
  - モニター検証（[monitor-program.md](../monitor-program.md)）から実際のフィードバックが得られた場合、
    誇張のない範囲での `testimonial` コンテンツ化を検討する（それまでは架空の声を作らない）。今回も新規テスティモニアルは作成していない。
