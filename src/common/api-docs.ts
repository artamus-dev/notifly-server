import { applyDecorators } from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiProperty,
  ApiPropertyOptional,
  ApiTooManyRequestsResponse,
  ApiUnauthorizedResponse,
  type ApiPropertyOptions,
} from '@nestjs/swagger';

/** Nest's default error body, documented so client generators get a type for it. */
export class ErrorResponseDto {
  /** @example 400 */
  statusCode: number;
  /** One message, or one per failed validation rule. */
  @ApiProperty({ oneOf: [{ type: 'string' }, { type: 'array', items: { type: 'string' } }] })
  message: string | string[];
  /** @example "Bad Request" */
  error: string;
}

/**
 * Integers are 64-bit on the app side (Kotlin `Long`); documenting them as int64 makes client
 * generators produce `Long`. Values are still limited to the JSON-safe range by validation.
 */
export const ApiInt64Property = (options: ApiPropertyOptions = {}) =>
  ApiProperty({ type: 'integer', format: 'int64', ...options } as ApiPropertyOptions);

export const ApiInt64PropertyOptional = (options: ApiPropertyOptions = {}) =>
  ApiPropertyOptional({ type: 'integer', format: 'int64', ...options } as ApiPropertyOptions);

/** Error responses shared by every authenticated endpoint. */
export const ApiDeviceErrors = () =>
  applyDecorators(
    ApiBadRequestResponse({
      description: 'The request failed validation.',
      type: ErrorResponseDto,
    }),
    ApiUnauthorizedResponse({
      description: 'Missing, invalid or revoked device token. Pair again.',
      type: ErrorResponseDto,
    }),
    ApiTooManyRequestsResponse({ description: 'Rate limit exceeded.', type: ErrorResponseDto }),
  );
