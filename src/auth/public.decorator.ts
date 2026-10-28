import { SetMetadata } from '@nestjs/common';

export const IS_PUBLIC = 'notifly:isPublic';

/** Opts a route out of device authentication. Everything else requires a paired device. */
export const Public = () => SetMetadata(IS_PUBLIC, true);
