import { Module } from '@nestjs/common';
import { InjectConnection, MongooseModule } from '@nestjs/mongoose';
import { Connection } from 'mongoose';
import { getDatabaseUri } from 'apps/gamenix-api/src/database/database.config';

@Module({
    imports: [
        MongooseModule.forRootAsync({
            useFactory: () => ({
                uri: getDatabaseUri(),
            }),
        }),
    ],
    exports: [MongooseModule],
})
export class DatabaseModule {
    constructor(@InjectConnection() connection: Connection) {
        if (connection.readyState === 1) {
            console.log(`MongoDB is connected into ${process.env.NODE_ENV ?? 'development'} db`);
        } else {
            console.log('DB is not connected!');
        }
    }
}
