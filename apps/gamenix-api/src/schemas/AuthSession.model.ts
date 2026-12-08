import { Schema, Types } from 'mongoose';

export interface AuthSession {
	_id: string;
	memberId: Types.ObjectId;
	sessionVersion: number;
	tokenHash: string;
	expiresAt: Date;
}

export default new Schema<AuthSession>({
	_id: { type: String, required: true },
	memberId: { type: Schema.Types.ObjectId, required: true },
	sessionVersion: { type: Number, required: true },
	tokenHash: { type: String, required: true },
	expiresAt: { type: Date, required: true, expires: 0 },
});
