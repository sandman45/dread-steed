# dread-steed

Module that helps handle a salesforce connection and all the fun mess that comes with salesforce.

https://gph.is/2sE5m9d

## Installation
    npm install dread-steed --save
## Configuration

pass this config object into dread steed

```javascript
    var config = {
      maxConnDuration:10.000,
      maxRetries:2,
      silent:true, // silence dreadsteed log messages Defaults to false
      errorTypes:['INVALID_SESSION_ID','UNABLE_TO_LOCK_ROW','INVALID_LOGIN','DUPLICATE_VALUE','SERVER_UNAVAILABLE','REQUEST_LIMIT_EXCEEDED'],
      maxEventListeners:100, // optional
      salesforce: {
        Username:        'salesforceapi@salesforce.com',
        Password:        'salesforcepassword',
        Endpoint:        'https://test.salesforce.com',//login.salesforce.com
        SecurityToken:   'thisisasecuritytoken',
      }
    };
```
`errorTypes` controls which Salesforce errors dread-steed recognizes. Only errors listed here are retried:
`INVALID_SESSION_ID` and `UNABLE_TO_LOCK_ROW` are retried with a fresh login, and `SERVER_UNAVAILABLE` and
`REQUEST_LIMIT_EXCEEDED` are retried on the next api user when more than one is configured.
Everything else is passed to your error callback and rejected.

`SecurityToken` is optional; leave it out if your org doesn't require one (for example, when your IP is trusted).

For handling of multiple salesforce connections.  
NOTE: Api user will switch if it hits an api limit and throws REQUEST_LIMIT_EXCEEDED or SERVER_UNAVAILABLE,
cycling back to the first user after the last one. Otherwise it will just use the 1 api user.

```javascript
    var config = {
      maxConnDuration:10.000,
      maxRetries:2,
      silent:true, // silence dreadsteed log messages Defaults to false
      errorTypes:['INVALID_SESSION_ID','UNABLE_TO_LOCK_ROW','INVALID_LOGIN','DUPLICATE_VALUE','SERVER_UNAVAILABLE','REQUEST_LIMIT_EXCEEDED'],
      maxEventListeners:100, // optional
      salesforce: [
        {
            Username:        'salesforceapi@salesforce.com',
            Password:        'salesforcepassword',
            Endpoint:        'https://test.salesforce.com',//login.salesforce.com
            SecurityToken:   'thisisasecuritytoken',
        },
        {
            Username:        'salesforceapi2@salesforce.com',
            Password:        'salesforcepassword',
            Endpoint:        'https://test.salesforce.com',//login.salesforce.com
            SecurityToken:   'thisisasecuritytoken',
        },
        {
            Username:        'salesforceapi3@salesforce.com',
            Password:        'salesforcepassword',
            Endpoint:        'https://test.salesforce.com',//login.salesforce.com
            SecurityToken:   'thisisasecuritytoken',
        },
        {
            Username:        'salesforceapi4@salesforce.com',
            Password:        'salesforcepassword',
            Endpoint:        'https://test.salesforce.com',//login.salesforce.com
            SecurityToken:   'thisisasecuritytoken',
        }
      ]
    };
```


## Error Handling

Optional if you want to handle errors and or log them in your own way

```javascript
    var errorCallback = function(err){
        //err - object
    };
```

### Optional callbacks


If you want to use callbacks for more than just error handling, you can optionally pass in an object with a callback for error handling and a callback for when the salesforce connection is established or re-established.

```javascript
    var errorCallback = function(err){
        //err - object
    };

    var connectionCallback = function(conn){
        //conn - jsforce connection object
    }

    var callbacks = {
        onError: errorCallback,
        onConnection: connectionCallback
    };
```


## Usage
```javascript
    var DreadSteed = require('dread-steed');
    var dreadSteed = new DreadSteed(config, errorCallback); //OR new DreadSteed(config, callbacks);
    var yourSalesForceQueryHere = "SELECT id, Name FROM Things WHERE id = '1' ";
```
## Public functions
### queryAsync
```javascript
    getAllTheThings = function(id){
        return dreadSteed.getConnection().then(function(conn){
            //use the connection!
            return conn.queryAsync(yourSalesForceQueryHere);
        }).catch(function(err){
            log.error(err);
            throw err;
        });
    }
```
### updateAsync
```javascript
    updateAllTheThings = function( updateObj, name ) {
      return dreadSteed.getConnection().then(function(conn){
        return conn.updateAsync( name, updateObj ).then(function( res ){
          return res;
        }).catch(function( err ){
          log.error(err);
          throw err;
        });
      }).catch(function(err){
        log.error(err);
        throw err;
      });
    }
```
### createAsync
```javascript
    createAllTheThings = function( newObj, name ) {
      return dreadSteed.getConnection().then(function(conn){
        return conn.createAsync(name, newObj).then(function(res) {
          return res;
        }).catch(function(err) {
          log.error(err);
          throw err;
        });
      }).catch(function(err) {
        log.error(err);
        throw err;
      });
    }
```

### deleteAsync
```javascript
    deleteTheThing = function ( Id ) {
      return dreadSteed.getConnection()
        .then(function ( conn ) {
          return conn.deleteAsync( 'Things', Id );
        }).catch(function(err) {
           log.error(err);
           throw err;
        });
    };
```

## Tests
    npm test

Tests use Node's built-in test runner (Node 18+) and a fake jsforce connection, so they never contact Salesforce.

## Releasing (maintainers)

1. In the release PR, bump `version` in package.json and add a line to Release History below.
2. Merge the PR into `master`.
3. Create a GitHub Release whose tag is the bare version (e.g. `0.1.2`, no `v`), targeting `master`.
4. Publishing the release runs `.github/workflows/publish.yml`, which checks the tag matches package.json,
   runs the tests and stages the version on npm with trusted publishing (`npm stage publish`).
5. Approve the staged version: npmjs.com → dread-steed → Staged Packages → Approve, or
   `npm stage approve <stage-id>` (find the id with `npm stage list dread-steed`). Approval asks for 2FA.
   The version isn't installable until it's approved.

## Release History
* 0.0.1 Initial release
* 0.0.2
* 0.0.3
* 0.0.4 Config changes
* 0.0.5 copyright added updated readme
* 0.0.6 error handle callback
* 0.0.7 removed unused salesforce config from README.md
* 0.0.8 allow optional callback for successful salesforce connections/re-connections
* 0.0.9 allow multiple api users to switch to when api limits are hit or server unavailable happens
* 0.0.10 Code cleanup and package json updates
* 0.0.11 changed to MIT license added LICENSE file
* 0.1.0 added a silent option to ignore console logs
* 0.1.1 Removed MomentJS dependency, Removed Lodash library. Moved to individual needed functions. Add Row lock error to retry logic on queries.
* 0.1.2 Fixed query retries always failing, fixed crash when switching past the last api user, fixed event listener leak, made `maxEventListeners` and `SecurityToken` optional, fixed `main` in package.json, stopped publishing the gif to npm, added tests.
