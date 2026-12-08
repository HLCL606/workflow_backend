import { IsNotEmpty, IsString, MaxLength } from 'class-validator';

export class CreateProjectDto {
  @IsString()
  @IsNotEmpty({ message: 'name 不能为空' })
  @MaxLength(100)
  name!: string;
}
