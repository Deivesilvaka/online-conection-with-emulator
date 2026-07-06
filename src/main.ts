import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import { Logger } from '@nestjs/common';
import { NestExpressApplication } from '@nestjs/platform-express';
import helmet from 'helmet';
import { AppModule } from './app.module';

async function bootstrap() {
  const app = await NestFactory.create<NestExpressApplication>(AppModule);

  if (process.env.TRUST_PROXY === 'true') {
    app.set('trust proxy', 1);
  }

  const crossOriginIsolated = process.env.ENABLE_CROSS_ORIGIN_ISOLATION === 'true';

  app.use(
    helmet({
      // O EmulatorJS injeta o núcleo compilado via <script src="blob:..."> (ver
      // initGameCore em data/src/emulator.js) e o glue code gerado pelo Emscripten
      // usa eval()/new Function() internamente para instanciar o módulo WASM —
      // confirmado rodando num Chromium real, não só lendo o código-fonte.
      // 'wasm-unsafe-eval' (mais restrito, só libera WebAssembly.instantiate) não
      // foi suficiente sozinho; sem 'unsafe-eval' o núcleo nunca chega a iniciar.
      // connect-src continua restrito a 'self' de propósito: isso bloqueia (por
      // design) a chamada de telemetria/verificação de versão que o EmulatorJS
      // faz para cdn.emulatorjs.org — inofensivo pro funcionamento, mas é uma
      // chamada a um domínio de terceiros que não precisamos permitir.
      contentSecurityPolicy: {
        directives: {
          ...helmet.contentSecurityPolicy.getDefaultDirectives(),
          'script-src': ["'self'", 'blob:', "'wasm-unsafe-eval'", "'unsafe-eval'"],
          'worker-src': ["'self'", 'blob:'],
          // O glue code do Emscripten busca os bytes do .wasm via fetch(blob:...);
          // sem blob: aqui o carregamento do núcleo trava com "fetching of the
          // wasm failed" (confirmado rodando num Chromium real).
          'connect-src': ["'self'", 'blob:'],
          // O default do helmet inclui upgrade-insecure-requests, que reescreve
          // toda requisição de sub-recurso (css/js/websocket) de http:// pra
          // https://. localhost é isento disso (contexto seguro por definição),
          // mas um LAN IP (ex.: celular acessando http://192.168.x.x:3000) não
          // é — o navegador tenta https:// nesse IP, não tem TLS escutando, e a
          // página carrega só o HTML, sem CSS/JS. Confirmado testando pelo
          // celular. Se um dia colocar TLS na frente (reverse proxy), sirva a
          // própria app já atrás de HTTPS em vez de reativar isso aqui.
          'upgrade-insecure-requests': null,
        },
      },
      // Mesma lógica do upgrade-insecure-requests acima: HSTS instrui o
      // navegador a *sempre* tentar HTTPS nesse host daí em diante. Útil se
      // esta app estiver atrás de um reverse proxy TLS (aí o header deveria
      // vir do proxy, não daqui) — mas quebra o acesso direto por IP local
      // em HTTP puro, que é o modo de uso documentado no README.
      hsts: false,
      // Opcional: habilita SharedArrayBuffer para a variante multi-thread do
      // núcleo (mais rápida). Só ligue se todo recurso servido for same-origin
      // (é o caso aqui, por estarmos com o EmulatorJS self-hosted) — COEP quebra
      // silenciosamente qualquer embed cross-origin adicionado depois sem CORP/CORS.
      crossOriginEmbedderPolicy: crossOriginIsolated ? { policy: 'require-corp' } : false,
    }),
  );

  const allowedOrigins = process.env.CORS_ORIGIN?.split(',').map((o) => o.trim()).filter(Boolean);
  app.enableCors({
    origin: allowedOrigins && allowedOrigins.length > 0 ? allowedOrigins : false,
    methods: ['GET', 'POST'],
    credentials: false,
  });

  const port = process.env.PORT ? Number(process.env.PORT) : 3000;
  await app.listen(port);
  Logger.log(`API rodando na porta ${port}`, 'Bootstrap');
}

bootstrap();
