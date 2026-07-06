# GBA Remote Emulator

API em NestJS que serve uma página com emulador de GBA (rota principal `/`) e
permite parear um controle remoto em outro dispositivo via WebSocket, usando
um código de 6 caracteres — sem precisar de login ou cadastro.

## Como funciona

1. `/` (host) abre a tela do emulador. Ao carregar, o cliente conecta via
   Socket.IO e recebe um código de 6 caracteres (`host:create` →
   `host:created`), válido por 5 minutos.
2. `/controller/` (celular) pede esse código, valida no servidor
   (`controller:join`) e, se válido, entra na mesma "sala" do Socket.IO.
3. Cada toque no gamepad do celular emite `input:event` (`{ button, action }`)
   que o servidor repassa **apenas** para o socket do host daquela sala.
4. Se o host ou o controle **caírem por mais de 20s** (janela de carência —
   ver seção de reconexão abaixo), a sala é destruída e o código invalidado.

Todo o estado de pareamento vive em memória, dentro de `PairingService`. Isso
é adequado para uma única instância do servidor; para múltiplas instâncias
atrás de load balancer, esse estado precisa ir para um store compartilhado
(Redis, por exemplo) — o adapter de Socket.IO também precisa do
`@socket.io/redis-adapter` nesse cenário.

## Setup

```bash
npm install
cp .env.example .env
npm run start:dev
```

Abra `http://localhost:3000` no navegador (emulador) e
`http://localhost:3000/controller/` no celular (na mesma rede, ou já
publicado atrás de HTTPS).

## Núcleo do emulador: EmulatorJS (self-hosted, núcleo mGBA)

O projeto já vem com o [EmulatorJS](https://emulatorjs.org) vendorizado em
`public/host/emulatorjs/`, self-hosted (sem CDN de terceiros em runtime),
com apenas o núcleo mGBA (o resto do pacote oficial, que traz núcleos de
dezenas de outros consoles, foi descartado — o vendor aqui tem ~6MB, não os
~300MB do pacote completo).

A ponte entre o WebSocket de controle e o emulador usa
`EJS_emulator.gameManager.simulateInput(player, buttonId, value)`
(`public/host/host.js`). Não é uma API oficialmente documentada, mas está
presente e estável no código-fonte atual do EmulatorJS — é o mesmo caminho
que a própria lib usa internamente para transformar teclado/gamepad em input
do núcleo. Os índices de botão seguem o enum `RETRO_DEVICE_ID_JOYPAD_*` do
libretro (padrão estável há mais de uma década, usado por todo core baseado
em libretro, incluindo o mGBA):

| Botão  | Índice |
|--------|--------|
| B      | 0      |
| SELECT | 2      |
| START  | 3      |
| UP     | 4      |
| DOWN   | 5      |
| LEFT   | 6      |
| RIGHT  | 7      |
| A      | 8      |
| L      | 10     |
| R      | 11     |

**Legal / licenciamento:**
- Não distribua ROMs nem BIOS de terceiros junto com este projeto — o
  `<input type="file">` na tela do host carrega a ROM localmente no
  navegador (`URL.createObjectURL(file)`); o arquivo nunca é
  enviado ao servidor.
- O EmulatorJS é licenciado sob **GPLv3** (veja
  `public/host/emulatorjs/LICENSE`, mantenha esse arquivo junto do vendor).
  O código deste repositório (backend NestJS, `host.js`, `controller.js`)
  não deriva do EmulatorJS — apenas consome a API pública dele de fora — mas
  se este projeto virar a base de um produto fechado, vale uma checagem
  jurídica sobre como a distribuição do EmulatorJS (inalterado) se encaixa
  no seu modelo de licenciamento.

**Atualizando o núcleo**: baixe a nova versão em
[github.com/EmulatorJS/EmulatorJS/releases](https://github.com/EmulatorJS/EmulatorJS/releases),
extraia (com `7z`) apenas `data/loader.js`, `data/emulator.min.js`,
`data/emulator.min.css`, `data/version.json`, `data/localization/`,
`data/compression/` e os arquivos `data/cores/mgba*` + `data/cores/reports/mgba.json`,
sobrescrevendo `public/host/emulatorjs/`. Revise o `CHANGES.md` da release
antes, já que `gameManager.simulateInput` é uma API interna e pode mudar de
assinatura sem aviso em versões futuras.

## Reconexão (celular/PC caindo e voltando sozinho)

WebSocket em celular cai e reconecta sozinho o tempo todo — tela apaga, o
navegador suspende a aba em segundo plano, troca de Wi-Fi/dados. Cada
reconexão do Socket.IO gera um `socket.id` novo. Sem tratar isso
explicitamente, o servidor simplesmente não reconhece mais aquele socket como
pertencente a uma sala, e os inputs seguintes são descartados **em
silêncio** — foi exatamente esse o sintoma relatado ("às vezes clico e não
vai, às vezes vai vários de uma vez": o segundo caso é o socket.io.client
reenviando localmente, de uma vez, os eventos que ficaram enfileirados
durante a instabilidade).

Como funciona a correção:
- Ao parear (`host:created` / `controller:joined`), o servidor também manda
  um `resumeToken` — um segredo de 32 hex chars, **diferente do código de 6
  caracteres**, nunca exibido na tela.
- Quando um socket cai, a sala não morre na hora: fica numa janela de
  carência de 20s (`RECONNECT_GRACE_MS` em `pairing.gateway.ts`).
- Ao reconectar, `host.js`/`controller.js` reenviam `{ code, resumeToken }`
  automaticamente (evento `host:create` / `controller:join`, reaproveitados —
  não há eventos novos no protocolo). Se ainda dentro da janela e o token
  bate, a sala é retomada com o novo `socket.id`, sem o usuário perceber nada
  além de um indicador "Reconectando…" passageiro.
- Se a carência expirar sem retomada, **aí sim** a sala é destruída e a outra
  ponta é avisada (`host:disconnected` / `controller:disconnected`).

**Por que o `resumeToken` existe** (e não só o código de 6 caracteres): sem
ele, qualquer dispositivo que soubesse o código de pareamento poderia
sequestrar uma sessão ativa durante a janela de carência de outra pessoa,
bastando reenviar `controller:join` com o mesmo código no momento certo. O
`resumeToken` só é entregue à ponta que já pareou legitimamente, então
retomar exige provar que já fazia parte da sessão — só o código sozinho não
basta mais.

**Trade-off aceito conscientemente:** durante os 20s de carência, a sala
"anterior" ainda existe e um MESMO invasor que já soubesse o código E o
resumeToken corretos poderia retomar no lugar do dispositivo legítimo (não
há verificação extra de identidade do dispositivo, só posse do token).
Isso é estritamente mais seguro que a alternativa "sem carência nenhuma"
(que tínhamos antes), mas é uma janela de exposição real, ainda que pequena
e condicionada a já ter vazado o token — não só o código. Se este projeto
for usado além de LAN doméstica/teste, vale considerar reduzir
`RECONNECT_GRACE_MS` ou atrelar o resume a mais algum fator.

## Decisões de segurança

- **Código de pareamento**: gerado com `crypto.randomInt` (CSPRNG), alfabeto
  de 31 caracteres sem ambíguos (sem `0/O`, `1/I/L`), válido por 5 minutos e
  de uso único (some da memória assim que alguém pareia ou expira).
- **Rate limiting de tentativas de pareamento**: 5 tentativas por 30s por IP
  (`PairingGateway`), para dificultar brute-force do espaço de códigos
  (31⁶ ≈ 887 milhões de combinações — o rate limit é a defesa real aqui, não
  o tamanho do espaço isoladamente).
- **Rate limiting de input**: 60 eventos/s por socket, para evitar flood/DoS
  via o canal de controle.
- **Isolamento de sala**: eventos de input só são retransmitidos para o
  socket do host daquela sala específica — nunca broadcast.
- **Validação de payload**: DTOs com `class-validator`
  (`whitelist + forbidNonWhitelisted`), botões restritos a um enum fechado.
  Erros de validação nunca vazam detalhes/stack trace ao cliente
  (`exceptionFactory` genérico no gateway).
- **CORS restritivo**: origem configurada via `CORS_ORIGIN`, nunca `*`. Sem
  essa variável, CORS fica fechado por padrão (fail secure).
- **Headers de segurança**: `helmet()` aplicado no bootstrap, com CSP restritiva
  (`script-src 'self' blob:` — o `blob:` é necessário porque o EmulatorJS
  carrega o núcleo compilado via `<script src="blob:...">`; sem essa liberação
  pontual o emulador não inicia). `Cross-Origin-Embedder-Policy` fica desligado
  por padrão e só é ativado via `ENABLE_CROSS_ORIGIN_ISOLATION=true` — habilita
  a variante multi-thread (mais rápida) do núcleo, mas só é seguro ligar
  enquanto todo recurso da página continuar same-origin.
- **IP para rate limiting**: só confia em `X-Forwarded-For` se
  `TRUST_PROXY=true` — evite ligar isso sem um reverse proxy confiável na
  frente, senão o header pode ser forjado pelo próprio cliente pra burlar o
  rate limit.
- **Sem PII/segredos em log**: o `PairingService` não loga o código de
  pareamento nem IPs.

## Próximos passos sugeridos (fora do escopo inicial)

- Métrica/alerta para taxa de `controller:join_error` — um pico pode indicar
  tentativa de brute-force.
- Se o produto crescer para múltiplas instâncias: mover o estado de salas e
  o rate limiter para Redis.
- `npm audit` periódico / Dependabot para as dependências deste projeto.
