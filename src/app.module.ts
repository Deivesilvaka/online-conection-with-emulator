import { Module } from '@nestjs/common';
import { ServeStaticModule } from '@nestjs/serve-static';
import { join } from 'path';
import { PairingModule } from './pairing/pairing.module';

@Module({
  imports: [
    // A ordem importa: a primeira entrada que casar com o caminho serve o arquivo.
    ServeStaticModule.forRoot({
      rootPath: join(process.cwd(), 'public', 'controller'),
      serveRoot: '/controller',
    }),
    ServeStaticModule.forRoot({
      rootPath: join(process.cwd(), 'public', 'host'),
      serveRoot: '/',
    }),
    PairingModule,
  ],
})
export class AppModule {}
