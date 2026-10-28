import { Type } from 'class-transformer';
import { IsNotEmpty, IsOptional, IsString, MaxLength, ValidateNested } from 'class-validator';
import { Trim } from '../../common/validation.js';

export class DeviceDetailsDto {
  /** Shown in `notifly devices`, e.g. "Pixel 9". */
  @Trim()
  @IsString()
  @IsNotEmpty()
  @MaxLength(100)
  name: string;

  /** @example "Google" */
  @Trim()
  @IsOptional()
  @IsString()
  @MaxLength(100)
  manufacturer?: string;

  /** @example "Pixel 9" */
  @Trim()
  @IsOptional()
  @IsString()
  @MaxLength(100)
  model?: string;

  /** @example "Android 16" */
  @Trim()
  @IsOptional()
  @IsString()
  @MaxLength(100)
  osVersion?: string;

  /** notifly app version name. @example "0.12.0" */
  @Trim()
  @IsString()
  @IsNotEmpty()
  @MaxLength(50)
  appVersion: string;
}

export class PairDeviceDto {
  /**
   * Code printed by `notifly pair` on the server. Case, spaces and dashes are ignored.
   * @example "7K3M-Q9TD"
   */
  @IsString()
  @IsNotEmpty()
  @MaxLength(32)
  pairingCode: string;

  @ValidateNested()
  @Type(() => DeviceDetailsDto)
  device: DeviceDetailsDto;
}
