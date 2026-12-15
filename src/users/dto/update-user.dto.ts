import { ApiPropertyOptional } from '@nestjs/swagger';
import {
  Validate,
  ValidationArguments,
  ValidatorConstraint,
  ValidatorConstraintInterface,
} from 'class-validator';

@ValidatorConstraint({ name: 'isValidUserNameUpdate', async: false })
class IsValidUserNameUpdateConstraint implements ValidatorConstraintInterface {
  validate(value: unknown, args: ValidationArguments) {
    const update = args.object as UpdateUserDto;

    if (update.firstName === undefined && update.lastName === undefined) {
      return false;
    }

    return (
      value === undefined ||
      (typeof value === 'string' && value.length > 0 && value.length <= 50)
    );
  }

  defaultMessage(args: ValidationArguments) {
    const update = args.object as UpdateUserDto;

    if (update.firstName === undefined && update.lastName === undefined) {
      return 'At least one of firstName or lastName must be provided';
    }
    if (typeof args.value !== 'string') {
      return `${args.property} must be a string`;
    }
    if (args.value.length === 0) {
      return `${args.property} should not be empty`;
    }
    return `${args.property} must be shorter than or equal to 50 characters`;
  }
}

export class UpdateUserDto {
  @ApiPropertyOptional({
    type: String,
    description: 'User first name',
    maxLength: 50,
    example: 'Jane',
  })
  @Validate(IsValidUserNameUpdateConstraint)
  firstName?: string;

  @ApiPropertyOptional({
    type: String,
    description: 'User last name',
    maxLength: 50,
    example: 'Smith',
  })
  @Validate(IsValidUserNameUpdateConstraint)
  lastName?: string;
}
