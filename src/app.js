'use strict';
require('module-alias/register');
const express = require('express');
const cors = require('cors');
require('dotenv').config({ path: './.env' });
const path = require('path');
const packageInstaller = require('./utils/packageInstaller');
const executeScripts = require('./scripts');

        

(async () => {
    try {

        
        // First, install necessary packages
        await packageInstaller(process.env.REQUIRED_PACKAGES);
        
        // Next, execute fetchRouteConfigs and combineRoutesConfigs
        await executeScripts();

        const dependencyManager = require('@helpers/dependencyManager')
        await dependencyManager()

        // After scripts execution, continue with environment data validation
        let environmentData = require('./envVariables')();
        if (!environmentData.success) {
            console.error('Server could not start. Not all environment variables are provided');
            process.exit(1);
        }

        // Initialize the rest of the application (after the scripts are done)
        require('./init');

        // Create an Express app instance
        const app = express();
        app.set('trust proxy', parseInt(process.env.RATE_LIMITER_NUMBER_OF_PROXIES));

        // Middleware and CORS setup
        app.use(cors());
        app.use((req, res, next) => {
            const [pathPart, queryPart] = req.originalUrl.split('?');
            let normalizedPath = pathPart.trim();

            // Collapse repeated slashes in the path.
            normalizedPath = normalizedPath.replace(/\/{2,}/g, '/');

            // Remove trailing junk characters and any trailing slash+junk combos.
            // Keep URL-safe path chars: alphanumerics, slash, underscore, hyphen, dot, tilde.
            normalizedPath = normalizedPath.replace(/[^A-Za-z0-9/_\-.~]+$/g, '');
            normalizedPath = normalizedPath.replace(/[^\w.\-~\/]*[\/]+[^\w.\-~\/]*$/g, (match) =>
                match.includes('/') ? '/' : ''
            );

            // Final cleanup in case trailing cleanup introduced repeated slashes.
            normalizedPath = normalizedPath.replace(/\/{2,}/g, '/');

            if (!normalizedPath) normalizedPath = '/';
            const normalizedUrl = queryPart ? `${normalizedPath}?${queryPart}` : normalizedPath;

            if (normalizedUrl !== req.originalUrl) {
                console.log(`[app] Normalized URL from "${req.originalUrl}" to "${normalizedUrl}"`);
                req.url = normalizedUrl;
                req.originalUrl = normalizedUrl;
            }
            next();
        });

        // Forward /brac-utility/* unchanged to the BRAC utility service (BRAC_UTILITY_SERVICE_BASE_URL)
        app.use('/brac-utility', (req, res) => {
            const target = new URL(process.env.BRAC_UTILITY_SERVICE_BASE_URL);
            const proxyReq = require(target.protocol === 'https:' ? 'https' : 'http').request(
                {
                    hostname: target.hostname,
                    port: target.port || (target.protocol === 'https:' ? 443 : 80),
                    path: req.originalUrl,
                    method: req.method,
                    headers: { ...req.headers, host: target.host },
                },
                (proxyRes) => {
                    res.writeHead(proxyRes.statusCode, proxyRes.headers);
                    proxyRes.pipe(res);
                }
            );
            proxyReq.on('error', (err) => {
                if (!res.headersSent) res.status(502).json({ responseCode: 'SERVER_ERROR', message: err.message, result: [] });
            });
            req.pipe(proxyReq);
        });

        // Set Access-Control-Allow-Origin header
        app.use((req, res, next) => {
            res.setHeader('Access-Control-Allow-Origin', process.env.ALLOWED_HOST);
            next();
        });

        // Load router packages and initialize the router
        const routerPackages = require('@utils/packageLoader').packageLoader();
        const validatedPackages = routerPackages; // Bypassing the validator for now
        const { initializeRouter } = require('@router');
        app.use(initializeRouter(validatedPackages));

        // Serve API documentation
        app.get(process.env.API_DOC_URL, (req, res) => {
            res.sendFile(path.join(__dirname, './api-doc/index.html'));
        });

        // Start the server
        app.listen(process.env.APPLICATION_PORT, (err) => {
            if (err) {
                onError(err);
            }
            console.log('Environment: ' + process.env.APPLICATION_ENV);
            console.log('Application is running on port: ' + process.env.APPLICATION_PORT);    
            
        });

    } catch (error) {
        // Handle any error from script execution or package installation
        console.error('Error in app initialization:', error);
        process.exit(1);
    }
})();
