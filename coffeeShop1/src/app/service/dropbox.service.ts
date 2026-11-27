import { Injectable } from '@angular/core';
import { HttpClient, HttpHeaders, HttpParams } from '@angular/common/http';
import { firstValueFrom } from 'rxjs';
import { DROPBOX_APPKEY, DROPBOX_APPSECRATE, DROPBOX_REFRESH_TOKEN } from '../common/constanst';
@Injectable({
  providedIn: 'root',
})
export class DropboxService {
  private dbx: any;
  private dropboxCtor: any = null;
  private tokenPromise: Promise<string> | null = null;
  constructor(private http: HttpClient) {}

  private async getDropboxCtor(): Promise<any> {
    if (!this.dropboxCtor) {
      const mod: any = await import('dropbox');
      this.dropboxCtor = mod.Dropbox || mod.default?.Dropbox || mod.default;
    }
    return this.dropboxCtor;
  }

  private async ensureAccessToken(): Promise<string> {
    const existing = sessionStorage.getItem('access_token');
    if (existing) {
      return existing;
    }
    return this.exchangeAuthorizationCodeForAccessToken();
  }

  private async getDropboxClient(): Promise<any> {
    const [DropboxCtor, accessToken] = await Promise.all([
      this.getDropboxCtor(),
      this.ensureAccessToken(),
    ]);
    this.dbx = new DropboxCtor({ accessToken });
    return this.dbx;
  }

  // uploadFile(filePath: string, fileContent: string) {
  //   this.dbx = new Dropbox({ accessToken: sessionStorage.getItem('access_token')!})
  //   return this.dbx.filesUpload({ path: filePath, contents: fileContent });
  // }

  // updateFile(filePath: string, fileContent: string)
  // {
  //   this.dbx = new Dropbox({ accessToken: sessionStorage.getItem('access_token')!})
  //   return this.dbx.filesUpload({
  //     path: filePath,
  //     contents: fileContent,
  //     mode: { '.tag': 'overwrite' }, // Overwrite the file
  //   });
  // }
  // async getFilesInFolder(folderPath: string) {
  //   this.dbx = new Dropbox({ accessToken: sessionStorage.getItem('access_token')!})
  //   try {
  //     const response = await this.dbx.filesListFolder({ path: folderPath });
  //     return response.result.entries;
  //   } catch (error) {
  //     console.error('Error listing files in the folder', error);
  //     throw error;
  //   }


  // }

  // async getFileData(filePath: string) {
  //   this.dbx = new Dropbox({ accessToken: sessionStorage.getItem('access_token')!})
  //   try {
  //     const response = await this.dbx.filesDownload({ path: filePath });
  //     return response.result;
  //   } catch (error) {
  //     console.error('Error downloading file data', error);
  //     throw error;
  //   }
  // }


  // async copyFile(sourcePath:any , destinationPath:any, copyType:any) {   
  //   let responseValue = ""; // Use the Dropbox SDK to copy the file
  //  await this.dbx.filesCopyV2({
  //     from_path: sourcePath,
  //     to_path: destinationPath,
  //   })
  //   .then(response => {
  //     console.log('File copied successfully:', response);
  //     responseValue = copyType + " successful"
  //   })
  //   .catch(error => {
  //       if (error.status === 409) {
    
  //         console.warn('Conflict: The file already exists at the destination path.');
  //         responseValue = copyType + " successful"
  //         // You can choose to log the error or take other actions if needed
  //       } 
  //       else{
  //         responseValue = copyType + " error"
  //         console.error('Error copying file:', error);
  //       }
    
  //   });
  //   return responseValue;
  // }


  exchangeAuthorizationCodeForAccessToken(): Promise<string> {
    if (this.tokenPromise) {
      return this.tokenPromise;
    }
    const dropboxAppKey = DROPBOX_APPKEY;
    const dropboxAppSecret = DROPBOX_APPSECRATE;

    const headers = new HttpHeaders({
      'Content-Type': 'application/x-www-form-urlencoded',
    });

    const params = new HttpParams()
      .set('refresh_token', DROPBOX_REFRESH_TOKEN)
      .set('grant_type', 'refresh_token')
      .set('client_id', dropboxAppKey)
      .set('client_secret', dropboxAppSecret);

    this.tokenPromise = firstValueFrom(
      this.http.post('https://api.dropboxapi.com/oauth2/token', params, { headers })
    )
      .then((response: any) => {
        const accessToken = response?.access_token || '';
        if (accessToken) {
          sessionStorage.setItem('access_token', accessToken);
        }
        return accessToken;
      })
      .finally(() => {
        this.tokenPromise = null;
      });

    return this.tokenPromise;
  }

  // async moveFile(fromPath: string, toPath: string) {
  //   try {
  //     await this.dbx.filesMoveV2({
  //       from_path: fromPath,
  //       to_path: toPath,
  //     });
  //     console.log(`File moved from ${fromPath} to ${toPath}`);
  //   } catch (error) {
  //     console.error('Error moving file:', error);
  //   }
  // }


  async copyFileToMultiplePaths(sourcePath:any, destinationPaths:any) {
    const dbx = await this.getDropboxClient();
    let status: any[] = []
    // Iterate through the destination paths and use the Dropbox SDK to copy the file to each path
    destinationPaths.forEach((destinationPath: any) => {
      dbx.filesCopyV2({
        from_path: sourcePath,
        to_path: destinationPath,
      })
      .then((response: any) => {
        status.push("success")
        console.log('File copied successfully to', destinationPath, ':', response);
      })
      .catch((error: any) => {
        console.error('Error copying file to', destinationPath, ':', error);
        if (error.status === 409) {
          status.push("success")
          console.warn('Conflict: The file already exists at the destination path.');
          // You can choose to log the error or take other actions if needed
        } else{
         let val =  this.copyFileWithRetry(sourcePath, destinationPath)
          status.push(val)
        }
      });
    });

    return status;
  }


  async  copyFileWithRetry(sourcePath:any, destinationPath:any) {
    const dbx = await this.getDropboxClient();
    let retries = 0; 
    let status: (string | Promise<void>)[] = []
    while (retries < 2) {
      try {
        await dbx.filesCopyV2({ from_path: sourcePath, to_path: destinationPath });
        console.log('File copied successfully.');
        status.push("success")
        break; // Exit the loop on success
      } catch (error:any) {
        if (error.status === 429) {
          // Rate limit exceeded, back off and retry
          const waitTime = Math.pow(2, retries) * 1000; // Exponential backoff
          console.log(`Rate limit exceeded. Retrying in ${waitTime / 1000} seconds.`);
          await new Promise(resolve => setTimeout(resolve, waitTime));
          retries++;
        } else {
          console.error('Error copying file:', error);
          break; // Exit the loop on other errors
        }
      }
    }

    return status;
  }
// working below retry code

  async uploadFile(filePath: string, fileContent: string) {
    let retries = 0;
    const maxRetries = 4
    let response;
    let retryDelay = 1000
    let lastError: any;
    while (retries < maxRetries) {
      try {
        const dbx = await this.getDropboxClient();
        response = await dbx.filesUpload({
          path: filePath,
          contents: fileContent,
          mode: { '.tag': 'add' },
        });
        console.log(`File uploaded successfully: ${filePath}`);
        return response; // Exit the function if the upload is successful
      } catch (error:any) {
        console.error(`Error uploadFile: ${error}`);
        lastError = error;
        retries++;
        if (retries < maxRetries) {
          console.log(`uploadFile Retrying in ${retryDelay}ms...`);
          await new Promise(resolve => setTimeout(resolve, retryDelay));
          retryDelay *= 2; // Exponential backoff, or use a fixed delay
        } else {
          // If retries are exhausted, return the error
          console.log(`uploadFile failed after ${maxRetries} retries.`);
        }
      }
    }
    return Promise.reject(lastError);
  
  }
  


  async updateFile(filePath: string, fileContent: string) {
    let retries = 0;
    const maxRetries = 4
    let response;
    let retryDelay = 1000
    let lastError: any;
    while (retries < maxRetries) {
      try {
        const dbx = await this.getDropboxClient();
        response = await dbx.filesUpload({
          path: filePath,
          contents: fileContent,
          mode: { '.tag': 'overwrite' }, // Overwrite the file
        });
        console.log(`File updated successfully: ${filePath}`);
        return response; // Exit the function if the upload is successful
      } catch (error:any) {
        console.error(`Error updateFile: ${error}`);
        lastError = error;
        retries++;
        if (retries < maxRetries) {
          console.log(`updateFile Retrying in ${retryDelay}ms...`);
          await new Promise(resolve => setTimeout(resolve, retryDelay));
          retryDelay *= 2; // Exponential backoff, or use a fixed delay
        } else {
          // If retries are exhausted, return the error
          console.log(`updateFile failed after ${maxRetries} retries.`);
        }
      }
    }
    return Promise.reject(lastError);
  
  }
  
  async getFilesInFolder(folderPath: string) {
  

    let retries = 0;
    const maxRetries = 4;
    let response;
    let retryDelay = 2000;
    let lastError: any;

    while (retries < maxRetries) {
      try {





        // this.dbx = new Dropbox({ accessToken: sessionStorage.getItem('access_token')! });
        // response = await this.dbx.filesListFolder({ path: folderPath , recursive: true});
        // console.log(`getFilesInFolder successfully: ${folderPath}`);
        // return response.result.entries; // Exit the function if the upload is successful


      const dbx = await this.getDropboxClient();
      const reloadCountCon = sessionStorage.getItem('recursive');
      let recursive = false;
      if(reloadCountCon=="true")
      {
        recursive= true;
      }
        
    
            let result = await dbx.filesListFolder({ path: folderPath, recursive: recursive,  include_deleted:false, limit:100,
              include_media_info:false});
            const entries: any[] = [];
            while (true) {
                entries.push(...result.result.entries);
                if (!result.result.has_more) break; // Exit loop if no more entries
                result = await dbx.filesListFolderContinue({ cursor: result.result.cursor });
            }

            console.log(`getFilesInFolder successfully: ${folderPath}`);
            if(recursive)
            {
              entries.shift()
            }
       
            return entries; // Exit the function if the upload is successful



            
      } catch (error: any) {
        console.error(`Error getFilesInFolder: ${error}`);
        lastError = error;
        retries++;
        if (retries < maxRetries) {
          console.log(`getFilesInFolder Retrying in ${retryDelay}ms...`);
          await new Promise(resolve => setTimeout(resolve, retryDelay));
          retryDelay *= 2; // Exponential backoff, or use a fixed delay
        } else {
          // If retries are exhausted, return the error
          console.log(`getFilesInFolder failed after ${maxRetries} retries.`);
        }
      }
    }

    // If the function reaches here, it means the API call was unsuccessful, and retries are exhausted
    return Promise.reject(lastError);
  }


  async getFileData(filePath: string) {
   
    let retries = 0;
    const maxRetries = 4
    let response;
    let lastError: any;
    let retryDelay = 1000
    while (retries < maxRetries) {
      try {
        const dbx = await this.getDropboxClient();
        response =  await dbx.filesDownload({ path: filePath });
        console.log(`filesDownload successfully: ${filePath}`);
        return  response.result; // Exit the function if the upload is successful
      } catch (error:any) {
        console.error(`Error filesDownload: ${error}`);
        lastError = error;
        retries++;
        if (retries < maxRetries) {
          console.log(`filesDownload Retrying in ${retryDelay}ms...`);
          await new Promise(resolve => setTimeout(resolve, retryDelay));
          retryDelay *= 2; // Exponential backoff, or use a fixed delay
        } else {
          // If retries are exhausted, return the error
          console.log(`filesDownload failed after ${maxRetries} retries.`);
        }
      }
    }
    return Promise.reject(lastError);
  
  }





  async copyFile(sourcePath:any , destinationPath:any, copyType:any) {
   
    let retries = 0;
    const maxRetries = 4
    let response;
    let retryDelay = 1000
    let lastError: any;
    while (retries < maxRetries) {
      try {
        const dbx = await this.getDropboxClient();
        response = await dbx.filesCopyV2({
          from_path: sourcePath,
          to_path: destinationPath,
        })
        console.log('File copied successfully:', response);
        response = copyType + " successful"
        return  response;
        // Exit the function if the upload is successful
      } catch (error:any) {
        console.error(`Error copyFile: ${error}`);
        lastError = error;
        retries++;
        if (retries < maxRetries) {
          console.log(`copyFile Retrying in ${retryDelay}ms...`);
          await new Promise(resolve => setTimeout(resolve, retryDelay));
          retryDelay *= 2; // Exponential backoff, or use a fixed delay
        } else {
          // If retries are exhausted, return the error
          console.log(`copyFile failed after ${maxRetries} retries.`);
        }
      }
    }
    return Promise.reject(lastError);
  }





  async moveFile(fromPath: string, toPath: string) {
    let retries = 0;
    const maxRetries = 4
    let response;
    let retryDelay = 1000
    let lastError: any;
    while (retries < maxRetries) {
      try {
        const dbx = await this.getDropboxClient();
        response =     await dbx.filesMoveV2({
          from_path: fromPath,
          to_path: toPath,
        });
        console.log('File moved successfully:', response);
        return  response;
        // Exit the function if the upload is successful
      } catch (error:any) {
        console.error(`Error moveFile: ${error}`);
        lastError = error;
        retries++;
        if (retries < maxRetries) {
          console.log(`moveFile Retrying in ${retryDelay}ms...`);
          await new Promise(resolve => setTimeout(resolve, retryDelay));
          retryDelay *= 2; // Exponential backoff, or use a fixed delay
        } else {
          // If retries are exhausted, return the error
          console.log(`moveFile failed after ${maxRetries} retries.`);
        }
      }
    }
    return Promise.reject(lastError);
  }


 

  async deleteFile(filePaths: string[]) {
    let retries = 0;
    const maxRetries = 4
    let response;
    let retryDelay = 1000
    let lastError: any;
    while (retries < maxRetries) {
      try {
        const dbx = await this.getDropboxClient();
        const entries = filePaths.map((path) => ({ path }));

      const response = await dbx.filesDeleteBatch({ entries });
        console.log('File deleted successfully:', response);
        return  response;
        // Exit the function if the upload is successful
      } catch (error:any) {
        console.error(`Error in File delete : ${error}`);
        lastError = error;
        retries++;
        if (retries < maxRetries) {
          console.log(`File delete Retrying in ${retryDelay}ms...`);
          await new Promise(resolve => setTimeout(resolve, retryDelay));
          retryDelay *= 2; // Exponential backoff, or use a fixed delay
        } else {
          // If retries are exhausted, return the error
          console.log(`File delete failed after ${maxRetries} retries.`);
        }
      }
    }
    return Promise.reject(lastError);
  }

}