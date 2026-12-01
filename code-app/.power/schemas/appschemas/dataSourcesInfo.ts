/*!
 * Copyright (C) Microsoft Corporation. All rights reserved.
 * This file is auto-generated. Do not modify it manually.
 * Changes to this file may be overwritten.
 */

export const dataSourcesInfo = {
  "sams_usecases": {
    "tableId": "",
    "version": "",
    "primaryKey": "sams_usecaseid",
    "dataSourceType": "Dataverse",
    "apis": {}
  },
  "sams_businessoutcomes": {
    "tableId": "",
    "version": "",
    "primaryKey": "sams_businessoutcomeid",
    "dataSourceType": "Dataverse",
    "apis": {}
  },
  "sams_caseevents": {
    "tableId": "",
    "version": "",
    "primaryKey": "sams_caseeventid",
    "dataSourceType": "Dataverse",
    "apis": {}
  },
  "sams_casenotes": {
    "tableId": "",
    "version": "",
    "primaryKey": "sams_casenoteid",
    "dataSourceType": "Dataverse",
    "apis": {}
  },
  "sams_connectorassessments": {
    "tableId": "",
    "version": "",
    "primaryKey": "sams_connectorassessmentid",
    "dataSourceType": "Dataverse",
    "apis": {}
  },
  "sams_connectors": {
    "tableId": "",
    "version": "",
    "primaryKey": "sams_connectorid",
    "dataSourceType": "Dataverse",
    "apis": {}
  },
  "transactioncurrencies": {
    "tableId": "",
    "version": "",
    "primaryKey": "transactioncurrencyid",
    "dataSourceType": "Dataverse",
    "apis": {}
  },
  "sams_domainreviews": {
    "tableId": "",
    "version": "",
    "primaryKey": "sams_domainreviewid",
    "dataSourceType": "Dataverse",
    "apis": {}
  },
  "environmentvariabledefinitions": {
    "tableId": "",
    "version": "",
    "primaryKey": "environmentvariabledefinitionid",
    "dataSourceType": "Dataverse",
    "apis": {}
  },
  "environmentvariablevalues": {
    "tableId": "",
    "version": "",
    "primaryKey": "environmentvariablevalueid",
    "dataSourceType": "Dataverse",
    "apis": {}
  },
  "sams_financecostlines": {
    "tableId": "",
    "version": "",
    "primaryKey": "sams_financecostlineid",
    "dataSourceType": "Dataverse",
    "apis": {}
  },
  "sams_governanceclasses": {
    "tableId": "",
    "version": "",
    "primaryKey": "sams_governanceclassid",
    "dataSourceType": "Dataverse",
    "apis": {}
  },
  "sams_governancerules": {
    "tableId": "",
    "version": "",
    "primaryKey": "sams_governanceruleid",
    "dataSourceType": "Dataverse",
    "apis": {}
  },
  "sams_inforequests": {
    "tableId": "",
    "version": "",
    "primaryKey": "sams_inforequestid",
    "dataSourceType": "Dataverse",
    "apis": {}
  },
  "sams_financeestimates": {
    "tableId": "",
    "version": "",
    "primaryKey": "sams_financeestimateid",
    "dataSourceType": "Dataverse",
    "apis": {}
  },
  "sams_roiactuals": {
    "tableId": "",
    "version": "",
    "primaryKey": "sams_roiactualid",
    "dataSourceType": "Dataverse",
    "apis": {}
  },
  "sams_notificationdeliveries": {
    "tableId": "",
    "version": "",
    "primaryKey": "sams_notificationdeliveryid",
    "dataSourceType": "Dataverse",
    "apis": {}
  },
  "privileges": {
    "tableId": "",
    "version": "",
    "primaryKey": "privilegeid",
    "dataSourceType": "Dataverse",
    "apis": {}
  },
  "sams_productconfigurations": {
    "tableId": "",
    "version": "",
    "primaryKey": "sams_productconfigurationid",
    "dataSourceType": "Dataverse",
    "apis": {}
  },
  "sams_roiconfigurations": {
    "tableId": "",
    "version": "",
    "primaryKey": "sams_roiconfigurationid",
    "dataSourceType": "Dataverse",
    "apis": {}
  },
  "sams_securitydecisionrequests": {
    "tableId": "",
    "version": "",
    "primaryKey": "sams_securitydecisionrequestid",
    "dataSourceType": "Dataverse",
    "apis": {}
  },
  "sams_securityreviews": {
    "tableId": "",
    "version": "",
    "primaryKey": "sams_securityreviewid",
    "dataSourceType": "Dataverse",
    "apis": {}
  },
  "sams_usecasesystems": {
    "tableId": "",
    "version": "",
    "primaryKey": "sams_usecasesystemid",
    "dataSourceType": "Dataverse",
    "apis": {}
  },
  "teams": {
    "tableId": "",
    "version": "",
    "primaryKey": "teamid",
    "dataSourceType": "Dataverse",
    "apis": {}
  },
  "retrieveuserprivileges": {
    "tableId": "",
    "version": "",
    "primaryKey": "",
    "dataSourceType": "Dataverse",
    "apis": {
      "RetrieveUserPrivileges": {
        "path": "/api/data/v9.2/systemusers({id})/Microsoft.Dynamics.CRM.RetrieveUserPrivileges",
        "method": "GET",
        "parameters": [
          {
            "name": "id",
            "in": "path",
            "required": true,
            "type": "string",
            "format": "guid"
          }
        ],
        "responseInfo": {
          "200": {
            "type": "object"
          }
        }
      }
    }
  },
  "whoami": {
    "tableId": "",
    "version": "",
    "primaryKey": "",
    "dataSourceType": "Dataverse",
    "apis": {
      "WhoAmI": {
        "path": "/api/data/v9.2/WhoAmI",
        "method": "GET",
        "parameters": [],
        "responseInfo": {
          "200": {
            "type": "object"
          }
        }
      }
    }
  }
};
