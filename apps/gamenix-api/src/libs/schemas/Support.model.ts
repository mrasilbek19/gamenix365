import { Schema } from 'mongoose';
import { SupportKind } from '../dto/support/support';

const SupportSchema = new Schema(
	{
		kind: { type: String, enum: SupportKind, required: true, immutable: true },
		category: String,
		ownerId: { type: Schema.Types.ObjectId, ref: 'Member', required: true, immutable: true },
		title: { type: String, trim: true, required: true, maxlength: 120 },
		content: { type: String, trim: true, required: true, maxlength: 4000 },
		published: { type: Boolean, default: false },
		reply: { type: String, trim: true, maxlength: 4000 },
	},
	{ collection: 'supportEntries', timestamps: true },
);

SupportSchema.index({ kind: 1, createdAt: -1, _id: -1 });
SupportSchema.index({ kind: 1, ownerId: 1, createdAt: -1, _id: -1 });

export default SupportSchema;
