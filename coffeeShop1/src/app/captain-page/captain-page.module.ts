import { NgModule } from '@angular/core';
import { RouterModule, Routes } from '@angular/router';
import { StaffSharedModule } from '../shared/staff-shared.module';
import { CaptainPageComponent } from './captain-page.component';

const routes: Routes = [{ path: '', component: CaptainPageComponent }];

@NgModule({
  declarations: [CaptainPageComponent],
  imports: [StaffSharedModule, RouterModule.forChild(routes)]
})
export class CaptainPageModule {}
